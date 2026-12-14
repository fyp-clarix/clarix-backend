import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { z } from 'zod';
import { MembershipRole, VerificationStatus } from '../../../../generated/prisma/enums.js';
import { MembershipService } from '../membership.service.js';
import type { OrgRequest } from '../membership.types.js';
import { roleAllows } from '../membership.roles.js';

export const ORG_ROLES_KEY = 'orgRoles';
// Every @OrgRoles route names its organization with this route parameter, e.g. /organizations/:orgId/members.
export const ORG_ID_PARAM = 'orgId';

const uuid = z.uuid();

// Attached by @OrgRoles, so it runs after the global SessionGuard and RolesGuard.
@Injectable()
export class OrgRolesGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly membershipService: MembershipService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const roles = this.reflector.getAllAndOverride<MembershipRole[] | undefined>(ORG_ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    // No @OrgRoles: not an organization route. An empty list still requires an ACTIVE membership.
    if (roles === undefined) return true;

    const request = context.switchToHttp().getRequest<OrgRequest>();
    if (!request.auth) throw new Error('@OrgRoles used on a route that SessionGuard did not authenticate');

    // Missing, or an array from a wildcard segment: the route is declared wrongly, not a client error.
    const orgId: unknown = request.params[ORG_ID_PARAM];
    if (typeof orgId !== 'string') throw new Error(`@OrgRoles used on a route without a :${ORG_ID_PARAM} parameter`);

    // A malformed id cannot name an organization; checking it here also keeps Prisma from failing on it.
    if (!uuid.safeParse(orgId).success) throw new NotFoundException('Organization not found');

    const access = await this.membershipService.findOrganizationAccess(orgId, request.auth.accountId);
    if (!access) throw new NotFoundException('Organization not found');

    if (access.verificationStatus !== VerificationStatus.VERIFIED) {
      throw new ForbiddenException('Organization is not verified');
    }
    if (!access.membership) throw new ForbiddenException('You are not an active member of this organization');
    if (!roleAllows(access.membership.role, roles)) {
      throw new ForbiddenException('Your organization role does not allow this action');
    }

    request.membership = access.membership;
    return true;
  }
}
