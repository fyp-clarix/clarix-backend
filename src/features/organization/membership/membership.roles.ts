import { MembershipRole } from '../../../generated/prisma/enums.js';

/**
 * Whether an organization role may do something allowed for `allowed` (an empty list: any active member).
 * The organization's ORG_ADMIN may do everything any role of its organization may (2026-12-14 decision), so every
 * role check in the backend goes through here rather than `allowed.includes(role)`.
 */
export function roleAllows(role: MembershipRole, allowed: readonly MembershipRole[]): boolean {
  return allowed.length === 0 || role === MembershipRole.ORG_ADMIN || allowed.includes(role);
}
