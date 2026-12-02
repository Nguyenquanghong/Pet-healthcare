import { expect, test, type BrowserContext } from '@playwright/test';

// M2.2: an admin limits a staff member to some branches from the settings page; the list loads only when the panel
// opens, an unticked list gives the whole chain back, and the server's refusal is shown.
async function fixture(context: BrowserContext) {
  const state = { staffReads: 0, puts: [] as Array<{ userId: string; branchIds: string[] }> };
  const branch = (id: string, name: string) => ({ id, code: id.toUpperCase(), name, address: null, phone: null, openingHours: null, isActive: true,
    createdAt: '2026-11-30T00:00:00.000Z', updatedAt: '2026-11-30T00:00:00.000Z' });
  const staff = [{ id: 'staff-9', fullName: 'Nhân viên A', role: 'staff', branchIds: [] as string[] }, { id: 'doctor-9', fullName: 'Bác sĩ B', role: 'doctor', branchIds: ['cn2'] }];
  const empty = { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 }, counts: {},
    related: { owners: [], pets: [], appointments: [], hotelBookings: [], medicalRecords: [], medicalImages: [], dailyCareNotes: [], notifications: [], invoices: [] } };
  await context.route('**/api/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === '/api/auth/me') return json({ user: { id: 'admin-1', role: 'admin', fullName: 'Admin', phone: '', permissions: ['branch.manage', 'booking.manage'] } });
    if (path === '/api/notifications/unread-count') return json({ unread: 0, asOf: new Date().toISOString() });
    if (path === '/api/branches') return json({ items: [branch('main', 'Nippon Pet Care'), branch('cn2', 'Chi nhánh 2')] });
    if (path === '/api/branches/staff' && request.method() === 'GET') { state.staffReads++; return json({ items: staff }); }
    const put = /^\/api\/branches\/staff\/([\w-]+)$/.exec(path);
    if (put && request.method() === 'PUT') {
      const { branchIds } = request.postDataJSON() as { branchIds: string[] };
      state.puts.push({ userId: put[1], branchIds });
      if (branchIds.includes('main') && put[1] === 'doctor-9') return json({ error: 'Có chi nhánh không tồn tại.' }, 422);
      const row = staff.find(item => item.id === put[1])!; row.branchIds = branchIds;
      return json({ staff: row });
    }
    // The settings page's dashboard regions are not under test: an unavailable dashboard keeps them empty.
    if (path.startsWith('/api/dashboard/')) return json({ error: 'Dashboard unavailable in this fixture.' }, 503);
    if (request.method() === 'GET') return json(empty);
    return json({ error: `Unexpected ${request.method()} ${path}` }, 501);
  });
  const page = await context.newPage();
  await page.addInitScript(token => sessionStorage.setItem('nipopeto_access_token', token), 'admin-staff-branches-token');
  await page.goto('/admin/settings');
  await expect(page.getByRole('region', { name: 'Quản lý chi nhánh' })).toBeVisible();
  return { page, state };
}

test('admin assigns a staff member to a branch, gives a doctor the whole chain back, and sees a refusal', async ({ context }) => {
  const { page, state } = await fixture(context);
  expect(state.staffReads).toBe(0);
  await page.getByText('Phân công chi nhánh cho bác sĩ và nhân viên').click();
  const staffCn2 = page.getByLabel('Nhân viên A làm việc tại Chi nhánh 2');
  await expect(staffCn2).not.toBeChecked();
  expect(state.staffReads).toBe(1);
  await staffCn2.check();
  await page.getByRole('button', { name: 'Lưu phân công' }).first().click();
  await expect(page.getByText('Đã giới hạn Nhân viên A vào 1 chi nhánh.')).toBeVisible();
  await page.getByLabel('Bác sĩ B làm việc tại Chi nhánh 2').uncheck();
  await page.getByRole('button', { name: 'Lưu phân công' }).nth(1).click();
  await expect(page.getByText('Bác sĩ B làm việc toàn chuỗi.')).toBeVisible();
  await page.getByLabel('Bác sĩ B làm việc tại Nippon Pet Care').check();
  await page.getByRole('button', { name: 'Lưu phân công' }).nth(1).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Có chi nhánh không tồn tại.' })).toBeVisible();
  expect(state.puts).toEqual([{ userId: 'staff-9', branchIds: ['cn2'] }, { userId: 'doctor-9', branchIds: [] }, { userId: 'doctor-9', branchIds: ['main'] }]);
});
