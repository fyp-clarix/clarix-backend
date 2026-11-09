import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../../prisma/prisma.service.js";
import { MembershipStatus, type MembershipRole } from "../../../generated/prisma/enums.js";

@Injectable()
export class MembershipRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  // Fails with P2002 if the account already has an ACTIVE membership (partial unique index).
  createActive(data: { organizationId: string; accountId: string; role: MembershipRole }) {
    return this.txHost.tx.organizationMembership.create({
      data: { ...data, status: MembershipStatus.ACTIVE },
      select: { id: true },
    });
  }

  // At most one row: partial unique index on accountId where status is ACTIVE.
  findActiveByAccountId(accountId: string) {
    return this.txHost.tx.organizationMembership.findFirst({
      where: { accountId, status: MembershipStatus.ACTIVE },
      select: {
        role: true,
        volunteerEnabled: true,
        organization: { select: { id: true, name: true } },
      },
    });
  }

  findOrganizationAccess(organizationId: string, accountId: string) {
    return this.txHost.tx.organization.findUnique({
      where: { id: organizationId },
      select: {
        verificationStatus: true,
        memberships: {
          where: { accountId, status: MembershipStatus.ACTIVE },
          select: { id: true, role: true, volunteerEnabled: true },
          take: 1,
        },
      },
    });
  }
}
