import { expect, test, type BrowserContext } from '@playwright/test';

// M2.1: the admin appointments page edits places per exam/Spa slot of a branch on demand; staff
// only read them; main keeps the original request shape (no branchId), and the server's 409
// (below what later slots hold) is shown, not swallowed. Staff limited to some branches (session branchIds)
// start on, and choose among, only those; any other branch answers 404 like the server.
async function fixture(context: BrowserContext, role: 'admin' | 'staff', options: { branchIds?: string[]; failMainOnce?: boolean } = {}) {
  const items = [{ resourceGroup: 'exam', capacity: 2, defaultCapacity: 2, custom: false }, { resourceGroup: 'spa', capacity: 2, defaultCapacity: 2, custom: false }];
  let mainFailures = options.failMainOnce ? 1 : 0;
  const state = { reads: [] as string[], patches: [] as Array<{ group: string; capacity: number; branchId?: string }> };
  const branch = (id: string, name: string) => ({ id, code: id.toUpperCase(), name, address: null, phone: null, openingHours: null, isActive: true,
    createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z' });
  const empty = { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 }, counts: {},
    related: { owners: [], pets: [], appointments: [], hotelBookings: [], medicalRecords: [], medicalImages: [], dailyCareNotes: [], notifications: [], invoices: [] } };
  const permissions = role === 'admin' ? ['booking.manage', 'appointment.capacity.manage'] : ['booking.manage'];
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === '/api/auth/me') return json({ user: { id: role + '-1', role, fullName: 'Slots ' + role, phone: '', permissions, ...(options.branchIds ? { branchIds: options.branchIds } : {}) } });
    if (path === '/api/notifications/unread-count') return json({ unread: 0, asOf: new Date().toISOString() });
    if (path === '/api/appointments' && request.method() === 'GET') return json(empty);
    if (path === '/api/branches') return json({ items: [branch('main', 'Nippon Pet Care'), branch('cn2', 'Chi nhánh 2'), branch('cn3', 'Chi nhánh 3')] });
    if (path === '/api/appointments/capacity' && request.method() === 'GET') {
      state.reads.push(url.search);
      const requested = url.searchParams.get('branchId') ?? 'main';
      if (options.branchIds && !options.branchIds.includes(requested)) return json({ error: 'Không tìm thấy chi nhánh.' }, 404);
      if (requested === 'main' && mainFailures > 0) { mainFailures--; return json({ error: 'Dịch vụ tạm thời không sẵn sàng.' }, 503); }
      return json({ branchId: requested, items });
    }
    const patch = /^\/api\/appointments\/capacity\/(\w+)$/.exec(path);
    if (patch && request.method() === 'PATCH') {
      const { capacity, ...rest } = request.postDataJSON() as { capacity: number; branchId?: string };
      state.patches.push({ group: patch[1], capacity, ...rest });
      if (capacity === 0) return json({ error: 'Không thể giảm sức chứa xuống dưới số lịch đã đặt của các khung giờ tới.' }, 409);
      const row = items.find(item => item.resourceGroup === patch[1])!;
      return json({ branchId: rest.branchId ?? 'main', capacity: { ...row, capacity, custom: true } });
    }
    if (request.method() === 'GET') return json(empty);
    return json({ error: `Unexpected ${request.method()} ${path}` }, 501);
  });
  const page = await context.newPage();
  await page.addInitScript(token => sessionStorage.setItem('nipopeto_access_token', token), role + '-slots-token');
  await page.goto('/admin/appointments');
  const panel = page.locator('details', { hasText: 'Sức chứa khung giờ khám / Spa' });
  await expect(panel).toBeVisible();
  return { page, state, panel };
}

test('admin opens the slot capacity panel on demand, saves main without branchId, then a branch with it, and sees the 409', async ({ context }) => {
  const { page, state, panel } = await fixture(context, 'admin');
  expect(state.reads).toEqual([]);
  await page.getByText('Sức chứa khung giờ khám / Spa theo chi nhánh').click();
  const exam = page.getByLabel('Sức chứa Khám bệnh');
  await expect(exam).toHaveValue('2');
  await exam.fill('3');
  await panel.getByRole('button', { name: 'Lưu', exact: true }).first().click();
  await expect(page.getByText('Đã lưu: Khám bệnh nhận 3 lịch mỗi khung giờ, áp dụng từ hôm nay.')).toBeVisible();
  await panel.getByLabel('Chi nhánh áp dụng').selectOption('cn2');
  await expect.poll(() => state.reads).toEqual(['', '?branchId=cn2']);
  await expect(exam).toHaveValue('2');
  await exam.fill('0');
  await panel.getByRole('button', { name: 'Lưu', exact: true }).first().click();
  await expect(page.getByRole('alert').filter({ hasText: 'dưới số lịch đã đặt' })).toBeVisible();
  expect(state.patches).toEqual([{ group: 'exam', capacity: 3 }, { group: 'exam', capacity: 0, branchId: 'cn2' }]);
});

test('staff read the slot capacities without a save button', async ({ context }) => {
  const { page, state, panel } = await fixture(context, 'staff');
  await page.getByText('Sức chứa khung giờ khám / Spa theo chi nhánh').click();
  await expect(page.getByLabel('Sức chứa Spa')).toBeDisabled();
  await expect(panel.getByRole('button', { name: 'Lưu', exact: true })).toHaveCount(0);
  expect(state.patches).toEqual([]);
});

test('the branch selector is offered even when the first load fails, so another branch can still be loaded', async ({ context }) => {
  const { page, state, panel } = await fixture(context, 'admin', { failMainOnce: true });
  await page.getByText('Sức chứa khung giờ khám / Spa theo chi nhánh').click();
  await expect(page.getByRole('alert').filter({ hasText: 'tạm thời không sẵn sàng' })).toBeVisible();
  await expect(page.getByLabel('Sức chứa Khám bệnh')).toHaveCount(0);
  await panel.getByLabel('Chi nhánh áp dụng').selectOption('cn2');
  await expect(page.getByLabel('Sức chứa Khám bệnh')).toHaveValue('2');
  expect(state.reads).toEqual(['', '?branchId=cn2']);
});

test('staff limited to branches open the panel on their first branch and are offered only those', async ({ context }) => {
  const { page, state, panel } = await fixture(context, 'staff', { branchIds: ['cn2', 'cn3'] });
  await page.getByText('Sức chứa khung giờ khám / Spa theo chi nhánh').click();
  await expect(page.getByLabel('Sức chứa Khám bệnh')).toHaveValue('2');
  const select = panel.getByLabel('Chi nhánh áp dụng');
  await expect(select).toHaveValue('cn2');
  await expect(select.locator('option')).toHaveText(['Chi nhánh 2', 'Chi nhánh 3']);
  await select.selectOption('cn3');
  await expect.poll(() => state.reads).toEqual(['?branchId=cn2', '?branchId=cn3']);
  expect(state.patches).toEqual([]);
});

test('staff limited to a single branch read it without a selector or any request for the main branch', async ({ context }) => {
  const { page, state, panel } = await fixture(context, 'staff', { branchIds: ['cn2'] });
  await page.getByText('Sức chứa khung giờ khám / Spa theo chi nhánh').click();
  await expect(page.getByLabel('Sức chứa Spa')).toHaveValue('2');
  await expect(panel.getByLabel('Chi nhánh áp dụng')).toHaveCount(0);
  expect(state.reads).toEqual(['?branchId=cn2']);
});
