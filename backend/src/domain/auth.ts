export const roles = ['owner', 'doctor', 'staff', 'admin'] as const;
export type Role = (typeof roles)[number];
// M2.2: branchIds is set (by currentAccount, from the account row) only for a staff member or doctor scoped
// to some branches; absent means the whole chain.
export type Actor = { sub: string; role: Role; branchIds?: string[] };
