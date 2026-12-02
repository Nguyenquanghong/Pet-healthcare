import { expect, test, type BrowserContext } from '@playwright/test';

// Multi-branch reception form: the time grid is shared by every branch but the free places are not, so a
// chosen time that is full at the newly picked branch is cleared; staff limited to some branches (session
// branchIds) are offered, start on and book at only those (any other branch answers 404 like the server).
const futureDay = () => new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);

async function fixture(context: BrowserContext, branchIds?: string[], active = ['main', 'cn2', 'cn3']) {
  const date = futureDay();
  const owner = { id: 'branch-owner', role: 'owner', fullName: 'Khách Chi Nhánh', phone: '0900000002' };
  const pet = { id: 'branch-pet', ownerId: owner.id, name: 'Bông', species: 'cat', breed: 'Mèo ta', gender: 'female', ageLabel: '', healthStatus: 'healthy', allergies: [] };
  const state = { availability: [] as string[], posts: [] as Array<Record<string, unknown>> };
  const branch = (id: string, name: string) => ({ id, code: id.toUpperCase(), name, address: null, phone: null, openingHours: null, isActive: true,
    createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z' });
  const list = (items: unknown[]) => ({ items, pagination: { page: 1, pageSize: 20, total: items.length, totalPages: items.length ? 1 : 0 }, counts: {},
    related: { owners: [owner], pets: [pet], appointments: [], hotelBookings: [], medicalRecords: [], medicalImages: [], dailyCareNotes: [], notifications: [], invoices: [] } });
  // main has room at 09:00; cn2 is full at 09:00 but free at 09:30.
  const slot = (time: string, remaining: number) => ({ time, remaining, past: false, available: remaining > 0 });
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === '/api/auth/me') return json({ user: { id: 'staff-1', role: 'staff', fullName: 'Lễ tân', phone: '', permissions: ['booking.manage'], ...(branchIds ? { branchIds } : {}) } });
    if (path === '/api/notifications/unread-count') return json({ unread: 0, asOf: new Date().toISOString() });
    // /branches lists active branches only, as the server does.
    if (path === '/api/branches') return json({ items: [branch('main', 'Nippon Pet Care'), branch('cn2', 'Chi nhánh 2'), branch('cn3', 'Chi nhánh 3')].filter(b => active.includes(b.id)) });
    if (path === '/api/owners') return json(list([owner]));
    if (path === '/api/pets') return json(list([pet]));
    if (path === '/api/appointments/availability') {
      state.availability.push(url.search);
      const requested = url.searchParams.get('branchId') ?? 'main';
      if (branchIds && !branchIds.includes(requested)) return json({ error: 'Không tìm thấy chi nhánh.' }, 404);
      if (!active.includes(requested)) return json({ error: 'Chi nhánh hiện tạm ngừng tiếp nhận lịch hẹn.' }, 409);
      const slots = requested === 'main' ? [slot('09:00', 2), slot('09:30', 1)] : requested === 'cn2' ? [slot('09:00', 0), slot('09:30', 1)] : [slot('09:00', 1), slot('09:30', 1)];
      return json({ type: url.searchParams.get('type'), date: url.searchParams.get('date'), resourceGroup: 'exam', durationMinutes: 30, slots });
    }
    if (path === '/api/appointments' && request.method() === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>;
      state.posts.push(body);
      return json({ appointment: { id: 'branch-appointment', ...body, ownerId: owner.id, status: 'pending', statusRevision: 0, createdBy: 'staff', clinicName: 'Nippon Pet Care',
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } }, 201);
    }
    if (request.method() === 'GET') return json(list([]));
    return json({ error: `Unexpected ${request.method()} ${path}` }, 501);
  });
  const page = await context.newPage();
  await page.addInitScript(token => sessionStorage.setItem('nipopeto_access_token', token), 'staff-branch-booking-token');
  await page.goto('/admin/appointments');
  await page.getByRole('button', { name: 'Tạo lịch khám / Spa' }).click();
  await page.locator('#reception-owner').selectOption(owner.id);
  await page.locator('#reception-pet').selectOption(pet.id);
  await page.locator('#reception-date').fill(date);
  return { page, state, date };
}

test('a time that is full at the newly chosen branch is cleared instead of failing on submit', async ({ context }) => {
  const { page, state } = await fixture(context);
  await expect(page.locator('#reception-branch')).toHaveValue('main');
  await page.locator('#reception-time').selectOption('09:00');
  await expect(page.locator('#reception-time')).toHaveValue('09:00');
  await page.locator('#reception-branch').selectOption('cn2');
  await expect(page.locator('#reception-time option[value="09:00"]')).toBeDisabled();
  await expect(page.locator('#reception-time')).toHaveValue('');
  // The required field is empty again, so the form cannot move on to the 409-prone confirmation step.
  expect(await page.locator('#reception-time').evaluate(select => (select as HTMLSelectElement).validity.valueMissing)).toBe(true);
  expect(state.availability.some(query => query.includes('branchId=cn2'))).toBe(true);
  expect(state.posts).toEqual([]);
});

test('staff limited to branches book at their first branch and are offered only those', async ({ context }) => {
  const { page, state, date } = await fixture(context, ['cn2', 'cn3']);
  const branch = page.locator('#reception-branch');
  await expect(branch).toHaveValue('cn2');
  await expect(branch.locator('option')).toHaveText(['Chi nhánh 2', 'Chi nhánh 3']);
  await page.locator('#reception-time').selectOption('09:30');
  expect(state.availability.every(query => query.includes('branchId=cn2'))).toBe(true);
  await page.getByRole('button', { name: 'Kiểm tra thông tin' }).click();
  await expect(page.getByText('Chi nhánh: Chi nhánh 2')).toBeVisible();
  await page.getByRole('button', { name: 'Xác nhận tạo lịch' }).click();
  await expect(page.getByText('Đã tạo lịch ở trạng thái Chờ xác nhận.', { exact: false })).toBeVisible();
  expect(state.posts).toHaveLength(1);
  expect(state.posts[0]).toMatchObject({ petId: 'branch-pet', date, time: '09:30', branchId: 'cn2' });
});

test('a scoped staff member whose first branch is suspended books at the next active one', async ({ context }) => {
  const { page, state } = await fixture(context, ['cn2', 'cn3'], ['main', 'cn3']);
  const branch = page.locator('#reception-branch');
  await expect(branch).toHaveValue('cn3');
  await expect(branch.locator('option')).toHaveText(['Chi nhánh 3']);
  await page.locator('#reception-time').selectOption('09:30');
  expect(state.availability.at(-1)).toContain('branchId=cn3');
  await page.getByRole('button', { name: 'Kiểm tra thông tin' }).click();
  await expect(page.getByText('Chi nhánh: Chi nhánh 3')).toBeVisible();
  await page.getByRole('button', { name: 'Xác nhận tạo lịch' }).click();
  await expect(page.getByText('Đã tạo lịch ở trạng thái Chờ xác nhận.', { exact: false })).toBeVisible();
  expect(state.posts).toHaveLength(1);
  expect(state.posts[0]).toMatchObject({ time: '09:30', branchId: 'cn3' });
});

test('with no active branch in scope the form explains it and sends nothing', async ({ context }) => {
  const { page, state } = await fixture(context, ['cn2'], ['main']);
  await expect(page.locator('#reception-branch option')).toHaveCount(0);
  await page.getByRole('button', { name: 'Kiểm tra thông tin' }).click();
  await expect(page.getByText('Không có chi nhánh đang hoạt động nào trong phạm vi của bạn để đặt.')).toBeVisible();
  expect(state.posts).toHaveLength(0);
});
