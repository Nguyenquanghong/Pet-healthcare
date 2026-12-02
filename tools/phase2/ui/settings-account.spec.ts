import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// Settings page (real branch data, change password) and the owner dashboard's clinic card.
// Every API call is intercepted: nothing here reaches a live backend.
type Branch = ReturnType<typeof branch>;
const STAMP = '2026-11-30T00:00:00.000Z';
const branch = (id: string, name: string, extra: Partial<{ address: string; phone: string; openingHours: string; isActive: boolean }> = {}) => ({
  id, code: id.toUpperCase(), name, address: null as string | null, phone: null as string | null, openingHours: null as string | null,
  isActive: true, createdAt: STAMP, updatedAt: STAMP, ...extra,
});
const MAIN = branch('main', 'Phòng khám Fixture Trung tâm', { address: '12 Đường Fixture, Quận Thử, Hà Nội', phone: '0900 000 111', openingHours: '07:30 - 19:30' });
const EMPTY_BRANCH = branch('cn2', 'Chi nhánh Fixture Hai');
const SUSPENDED = branch('cn3', 'Chi nhánh Fixture Ba', { address: '3 Ngõ Ba', isActive: false });

const CORE = { asOf: STAMP, pets: [], owners: [], hotelBookings: [], summary: { totals: {}, species: {}, hotelStatus: {} } };
const CLINIC = { asOf: STAMP, pets: [], owners: [], appointments: [], medicalRecords: [], summary: { totals: {}, appointmentStatus: {}, todayAppointments: 0 } };
const EMPTY_PAGE = { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 }, counts: {}, related: {} };
const TOKEN_KEY = 'nipopeto_access_token';

type Options = { role?: 'admin' | 'staff' | 'doctor' | 'owner'; permissions?: string[]; branches?: Branch[] };

async function fixture(context: BrowserContext, { role = 'staff', permissions = ['appointment.manage'], branches = [MAIN, EMPTY_BRANCH] }: Options = {}) {
  const state = {
    branchUrls: [] as string[],
    branchStatus: 200,
    passwordPosts: [] as Array<{ body: unknown; authorization: string | undefined }>,
    // What the next POST /auth/me/password answers.
    passwordReply: { status: 204, body: undefined as unknown },
  };
  await context.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (path === '/api/auth/me') return json({ user: { id: `${role}-1`, role, fullName: 'Người dùng Fixture', phone: '', permissions } });
    if (path === '/api/notifications/unread-count') return json({ unread: 0, asOf: new Date().toISOString() });
    if (path === '/api/dashboard/core') return json(CORE);
    if (path === '/api/dashboard/clinic') return json(CLINIC);
    if (path === '/api/branches' && request.method() === 'GET') {
      state.branchUrls.push(url.pathname + url.search);
      if (state.branchStatus !== 200) return json({ error: 'Branch list unavailable.' }, state.branchStatus);
      // Inactive branches are listed only on request (branch.manage), as the server does.
      return json({ items: branches.filter(item => item.isActive || url.searchParams.get('includeInactive') === 'true') });
    }
    if (path === '/api/auth/me/password' && request.method() === 'POST') {
      state.passwordPosts.push({ body: request.postDataJSON(), authorization: request.headers()['authorization'] });
      return state.passwordReply.body === undefined ? route.fulfill({ status: state.passwordReply.status }) : json(state.passwordReply.body, state.passwordReply.status);
    }
    if (request.method() === 'GET') return json(EMPTY_PAGE);
    return json({ error: `Unexpected ${request.method()} ${path}` }, 501);
  });
  const page = await context.newPage();
  await page.addInitScript(([key, token]) => sessionStorage.setItem(key, token), [TOKEN_KEY, `settings-account-${role}`]);
  return { page, state };
}

const branchItem = (page: Page, name: string) => page.getByRole('region', { name: 'Thông tin cơ sở' }).getByRole('listitem').filter({ hasText: name });

test('settings page lists each branch with its real details and no sample text', async ({ context }) => {
  const { page, state } = await fixture(context);
  await page.goto('/admin/settings');
  const main = branchItem(page, 'Phòng khám Fixture Trung tâm');
  await expect(main).toContainText('(MAIN)');
  await expect(main).toContainText('Đang hoạt động');
  await expect(main).toContainText('12 Đường Fixture, Quận Thử, Hà Nội');
  await expect(main).toContainText('0900 000 111');
  await expect(main).toContainText('07:30 - 19:30');
  // A branch without address, phone or hours shows a dash for each, not invented values.
  await expect(branchItem(page, 'Chi nhánh Fixture Hai').locator('dd')).toHaveText(['—', '—', '—']);
  await expect(page.getByText(/minh họa/i)).toHaveCount(0);
  for (const placeholder of ['1900 6868', '18 Phạm Hùng', 'Nippon Pet Care']) await expect(page.getByText(placeholder)).toHaveCount(0);
  // Without branch.manage the plain (active-only) list is read, and the management panel is absent.
  expect(state.branchUrls).toEqual(['/api/branches']);
  await expect(page.getByRole('region', { name: 'Quản lý chi nhánh' })).toHaveCount(0);
});

test('an admin sees suspended branches too, from one shared request', async ({ context }) => {
  const { page, state } = await fixture(context, { role: 'admin', permissions: ['branch.manage'], branches: [MAIN, EMPTY_BRANCH, SUSPENDED] });
  await page.goto('/admin/settings');
  await expect(page.getByRole('region', { name: 'Quản lý chi nhánh' })).toBeVisible();
  await expect(branchItem(page, 'Chi nhánh Fixture Ba')).toContainText('Ngừng hoạt động');
  await expect(branchItem(page, 'Chi nhánh Fixture Ba')).toContainText('3 Ngõ Ba');
  expect(state.branchUrls).toEqual(['/api/branches?includeInactive=true']);
});

test('a failed branch list is reported with a retry and no stand-in data', async ({ context }) => {
  const { page, state } = await fixture(context);
  state.branchStatus = 503;
  await page.goto('/admin/settings');
  await expect(page.getByRole('alert').filter({ hasText: 'Chưa cập nhật được thông tin cơ sở' })).toBeVisible();
  await expect(branchItem(page, 'Fixture')).toHaveCount(0);
  state.branchStatus = 200;
  await page.getByRole('button', { name: 'Thử lại thông tin cơ sở' }).click();
  await expect(branchItem(page, 'Phòng khám Fixture Trung tâm')).toContainText('07:30 - 19:30');
  await expect(page.getByRole('alert').filter({ hasText: 'Chưa cập nhật được thông tin cơ sở' })).toHaveCount(0);
});

test.describe('owner dashboard clinic card', () => {
  const NIGHT = branch('cn2', 'Chi nhánh Fixture Đêm', { address: '2 Phố Đêm', openingHours: '22:00 - 06:00' });
  const FREE_TEXT = branch('cn3', 'Chi nhánh Fixture Chữ', { address: '3 Phố Chữ', openingHours: 'Thứ 2 - Thứ 6: 8h - 17h' });
  const NO_HOURS = branch('cn4', 'Chi nhánh Fixture Trống');
  const card = (page: Page) => page.getByRole('region', { name: 'Thông tin cơ sở' });

  test('shows real branch details, no distance, and open status only where hours can be read', async ({ context }) => {
    const { page } = await fixture(context, { role: 'owner', branches: [MAIN, NIGHT, FREE_TEXT, NO_HOURS] });
    // 10:00 in Ho Chi Minh (the browser runs in UTC): inside 07:30 - 19:30, outside 22:00 - 06:00.
    await page.clock.setFixedTime(new Date('2026-12-02T03:00:00Z'));
    await page.goto('/owner/dashboard');
    const main = card(page).getByRole('listitem').filter({ hasText: 'Phòng khám Fixture Trung tâm' });
    await expect(main).toContainText('12 Đường Fixture, Quận Thử, Hà Nội');
    await expect(main).toContainText('07:30 - 19:30');
    await expect(main).toContainText('Đang mở cửa');
    await expect(card(page).getByRole('listitem').filter({ hasText: 'Chi nhánh Fixture Đêm' })).toContainText('Ngoài giờ làm việc');
    // Free-text hours cannot be read, so no status is claimed; the text itself is still shown.
    const freeText = card(page).getByRole('listitem').filter({ hasText: 'Chi nhánh Fixture Chữ' });
    await expect(freeText).toContainText('Thứ 2 - Thứ 6: 8h - 17h');
    await expect(freeText).not.toContainText(/Đang mở cửa|Ngoài giờ/);
    await expect(card(page).getByText('Đang mở cửa')).toHaveCount(1);
    // Three branches are listed, the fourth is summarised.
    await expect(card(page).getByRole('listitem')).toHaveCount(3);
    await expect(card(page)).toContainText('và 1 chi nhánh khác');
    for (const invented of [/2\.4\s*km/, /Cách bạn/, /Bệnh viện Thú y Mỹ Đình/]) await expect(page.getByText(invented)).toHaveCount(0);
  });

  test('an unreachable branch list leaves a neutral card with no distance or open claim', async ({ context }) => {
    const { page, state } = await fixture(context, { role: 'owner' });
    state.branchStatus = 503;
    await page.goto('/owner/dashboard');
    await expect(card(page).getByRole('alert')).toContainText('Chưa cập nhật được thông tin cơ sở');
    await expect(card(page).getByRole('listitem')).toHaveCount(0);
    for (const invented of [/km/, /Đang mở cửa/, /Cách bạn/]) await expect(card(page).getByText(invented)).toHaveCount(0);
  });
});

test.describe('change password in the admin area', () => {
  const CURRENT = 'old-password-1', NEXT = 'new-password-2';
  const fill = async (page: Page, values: { current?: string; next?: string; confirm?: string }) => {
    await page.getByLabel('Mật khẩu hiện tại', { exact: true }).fill(values.current ?? CURRENT);
    await page.getByLabel('Mật khẩu mới', { exact: true }).fill(values.next ?? NEXT);
    await page.getByLabel('Nhập lại mật khẩu mới', { exact: true }).fill(values.confirm ?? values.next ?? NEXT);
  };
  const submit = (page: Page) => page.getByRole('button', { name: 'Đổi mật khẩu', exact: true }).click();

  test('a staff member changes the password, is signed out and told to sign in again', async ({ context }) => {
    const { page, state } = await fixture(context, { role: 'staff' });
    await page.goto('/admin/settings');
    await expect(page.getByRole('region', { name: 'Đổi mật khẩu' })).toBeVisible();
    await fill(page, {});
    await submit(page);
    await expect(page).toHaveURL(/\/admin\/login$/);
    await expect(page.getByRole('status').filter({ hasText: 'Đã đổi mật khẩu. Hãy đăng nhập lại bằng mật khẩu mới.' })).toBeVisible();
    expect(state.passwordPosts).toEqual([{ body: { currentPassword: CURRENT, newPassword: NEXT, confirmPassword: NEXT }, authorization: 'Bearer settings-account-staff' }]);
    // The server revoked the old sessions, so the browser must not keep sending the old token.
    expect(await page.evaluate(key => sessionStorage.getItem(key), TOKEN_KEY)).toBeNull();
  });

  test('a doctor reaches the same form from the settings page', async ({ context }) => {
    const { page } = await fixture(context, { role: 'doctor' });
    await page.goto('/admin/settings');
    await expect(page.getByRole('region', { name: 'Đổi mật khẩu' })).toBeVisible();
    await expect(page.getByLabel('Mật khẩu hiện tại', { exact: true })).toHaveAttribute('autocomplete', 'current-password');
  });

  for (const [status, message] of [[401, 'Current password is incorrect.'], [422, 'New password must be different from the current password.']] as const) {
    test(`a ${status} answer is shown in an alert, keeps the session and allows a retry`, async ({ context }) => {
      const { page, state } = await fixture(context);
      state.passwordReply = { status, body: { error: message } };
      await page.goto('/admin/settings');
      await fill(page, {});
      await submit(page);
      await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
      await expect(page).toHaveURL(/\/admin\/settings$/);
      expect(await page.evaluate(key => sessionStorage.getItem(key), TOKEN_KEY)).toBe('settings-account-staff');
      // The form stays editable with what was typed, and the same request can go out again.
      await expect(page.getByLabel('Mật khẩu hiện tại', { exact: true })).toHaveValue(CURRENT);
      await expect(page.getByRole('button', { name: 'Đổi mật khẩu', exact: true })).toBeEnabled();
      state.passwordReply = { status: 204, body: undefined };
      await submit(page);
      await expect(page).toHaveURL(/\/admin\/login$/);
      expect(state.passwordPosts).toHaveLength(2);
    });
  }

  for (const [name, values, message] of [
    ['missing current password', { current: '' }, 'Nhập mật khẩu hiện tại.'],
    ['too short', { next: 'short' }, 'Mật khẩu mới phải có từ 8 đến 128 ký tự.'],
    ['confirmation differs', { confirm: 'something-else-3' }, 'Mật khẩu nhập lại không khớp với mật khẩu mới.'],
    ['same as the current one', { next: CURRENT }, 'Mật khẩu mới phải khác mật khẩu hiện tại.'],
  ] as const) {
    test(`${name} is refused in the form without a request`, async ({ context }) => {
      const { page, state } = await fixture(context);
      await page.goto('/admin/settings');
      await fill(page, values);
      await submit(page);
      await expect(page.getByRole('alert').filter({ hasText: message })).toBeVisible();
      expect(state.passwordPosts).toHaveLength(0);
      await expect(page).toHaveURL(/\/admin\/settings$/);
    });
  }
});
