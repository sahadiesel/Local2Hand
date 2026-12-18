import { isHqAdmin, SUPER_ADMIN_EMAIL, type UserRole } from '@local2hand/shared';

export function isSuperAdminEmail(email: string | null | undefined): boolean {
  return email?.trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export function canEnterAdmin(email: string | null | undefined, roles: readonly UserRole[] | undefined): boolean {
  if (isHqAdmin({ email, roles })) return true;
  return Boolean(roles?.includes('staff') || roles?.includes('branch_admin'));
}

/** Branch admins stay out of finance, settings, and branch management. Staff still see those screens. */
export function seesHeadquartersMenus(email: string | null | undefined, roles: readonly UserRole[] | undefined): boolean {
  if (isHqAdmin({ email, roles })) return true;
  return !roles?.includes('branch_admin');
}

/** Null means company-wide. A string locks the session to that branch. `''` means a branch admin with no branch yet. */
export function branchScopeId(
  email: string | null | undefined,
  roles: readonly UserRole[] | undefined,
  assignedBranchId: string | null | undefined,
): string | null {
  if (isHqAdmin({ email, roles })) return null;
  if (roles?.includes('branch_admin')) return assignedBranchId ?? '';
  return null;
}

export function canEditRates(email: string | null | undefined, roles: readonly UserRole[] | undefined): boolean {
  if (isSuperAdminEmail(email)) return true;
  return Boolean(roles?.includes('admin'));
}
