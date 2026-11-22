import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../../prisma/prisma.service.js";
import { Prisma } from "../../../generated/prisma/client.js";
import { MembershipRole, MembershipStatus } from "../../../generated/prisma/enums.js";

// A member as other members of the organization see it. No phone.
export const memberView = {
  id: true,
  accountId: true,
  role: true,
  status: true,
  volunteerEnabled: true,
  joinedAt: true,
  endedAt: true,
  account: { select: { displayName: true, email: true, avatarKey: true } },
} satisfies Prisma.OrganizationMembershipSelect;

export type MemberView = Prisma.OrganizationMembershipGetPayload<{ select: typeof memberView }>;

type Page = { limit: number; offset: number };

@Injectable()
export class MembershipRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  // Fails with P2002 if the account already has an ACTIVE membership (partial unique index).
  createActive(data: { organizationId: string; accountId: string; role: MembershipRole }) {
    return this.txHost.tx.organizationMembership.create({
      data: { ...data, status: MembershipStatus.ACTIVE },
      select: memberView,
    });
  }

  // At most one row: partial unique index on accountId where status is ACTIVE.
  findActiveByAccountId(accountId: string) {
    return this.txHost.tx.organizationMembership.findFirst({
      where: { accountId, status: MembershipStatus.ACTIVE },
      select: {
        role: true,
        volunteerEnabled: true,
        organization: { select: { id: true, name: true, logoKey: true } },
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

  async findManyByOrganization(
    organizationId: string,
    status: MembershipStatus,
    page: Page,
  ): Promise<{ items: MemberView[]; total: number }> {
    const where = { organizationId, status } satisfies Prisma.OrganizationMembershipWhereInput;
    const [items, total] = await Promise.all([
      this.txHost.tx.organizationMembership.findMany({
        where,
        orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
        take: page.limit,
        skip: page.offset,
        select: memberView,
      }),
      this.txHost.tx.organizationMembership.count({ where }),
    ]);

    return { items, total };
  }

  // Scoped to the route's organization, so a membership id from another organization is not found.
  findInOrganization(id: string, organizationId: string) {
    return this.txHost.tx.organizationMembership.findFirst({
      where: { id, organizationId },
      select: memberView,
    });
  }

  // Conditional so a membership deactivated concurrently is not changed.
  async updateIfActive(
    id: string,
    data: { role?: MembershipRole; volunteerEnabled?: boolean },
  ): Promise<boolean> {
    const { count } = await this.txHost.tx.organizationMembership.updateMany({
      where: { id, status: MembershipStatus.ACTIVE },
      data,
    });

    return count === 1;
  }

  // Conditional so concurrent deactivations cannot both succeed. Keeps the row as history.
  async deactivateIfActive(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.organizationMembership.updateMany({
      where: { id, status: MembershipStatus.ACTIVE },
      data: { status: MembershipStatus.INACTIVE, endedAt: new Date() },
    });

    return count === 1;
  }

  // Locks the organization's ACTIVE ORG_ADMIN rows until the transaction ends and returns their ids.
  // Two concurrent demotions/deactivations then run one after the other, and the second one sees the
  // first one's change, so they cannot together remove the last ORG_ADMIN. Call inside a transaction.
  // ORDER BY takes the locks in one fixed order, so two such transactions cannot deadlock.
  async lockActiveOrgAdmins(organizationId: string): Promise<string[]> {
    const rows = await this.txHost.tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "OrganizationMembership"
      WHERE "organizationId" = ${organizationId}::uuid
        AND "status" = 'ACTIVE' AND "role" = 'ORG_ADMIN'
      ORDER BY "id"
      FOR UPDATE
    `;

    return rows.map((row) => row.id);
  }
}
