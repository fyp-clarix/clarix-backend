import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";
import { AccountStatus, type PlatformRole } from "../../generated/prisma/enums.js";

export const accountView = {
  id: true,
  email: true,
  displayName: true,
  avatarKey: true,
  phone: true,
  platformRole: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AccountSelect;

export type AccountView = Prisma.AccountGetPayload<{ select: typeof accountView }>;

// Administrator listing: no phone, which is private to the owner and staff handling its requests.
export const adminAccountView = {
  id: true,
  email: true,
  displayName: true,
  avatarKey: true,
  platformRole: true,
  status: true,
  createdAt: true,
} satisfies Prisma.AccountSelect;

export type AdminAccountView = Prisma.AccountGetPayload<{ select: typeof adminAccountView }>;

@Injectable()
export class AccountRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  findCredentialsByEmail(email: string) {
    return this.txHost.tx.account.findUnique({
      where: { email },
      select: { id: true, passwordHash: true, status: true },
    });
  }

  findById(id: string) {
    return this.txHost.tx.account.findUnique({
      where: { id },
      select: accountView,
    });
  }

  create(data: Prisma.AccountCreateInput) {
    return this.txHost.tx.account.create({
      data,
      select: accountView,
    });
  }

  async findMany(
    where: Prisma.AccountWhereInput,
    page: { limit: number; offset: number },
  ): Promise<{ items: AdminAccountView[]; total: number }> {
    const [items, total] = await Promise.all([
      this.txHost.tx.account.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: page.limit,
        skip: page.offset,
        select: adminAccountView,
      }),
      this.txHost.tx.account.count({ where }),
    ]);

    return { items, total };
  }

  async existsByRole(platformRole: PlatformRole): Promise<boolean> {
    const account = await this.txHost.tx.account.findFirst({
      where: { platformRole },
      select: { id: true },
    });

    return account !== null;
  }

  // Transaction-scoped: held until the surrounding transaction commits or rolls back.
  // Serializes first-admin bootstrap, which no unique index can enforce.
  async lockAdminBootstrap(): Promise<void> {
    await this.txHost.tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('clarix:admin-bootstrap'))`;
  }

  // Every status appears, with 0 when no account has it.
  async countByStatus(): Promise<Record<AccountStatus, number>> {
    const groups = await this.txHost.tx.account.groupBy({ by: ["status"], _count: { _all: true } });
    const counts = Object.fromEntries(Object.values(AccountStatus).map((s) => [s, 0])) as Record<AccountStatus, number>;
    for (const g of groups) counts[g.status] = g._count._all;
    return counts;
  }

  // Conditional so concurrent suspensions cannot both succeed.
  async suspendIfActive(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.account.updateMany({
      where: { id, status: 'ACTIVE' },
      data: { status: 'SUSPENDED' },
    });

    return count === 1;
  }

  // Conditional so concurrent reactivations cannot both succeed.
  async reactivateIfSuspended(id: string): Promise<boolean> {
    const { count } = await this.txHost.tx.account.updateMany({
      where: { id, status: 'SUSPENDED' },
      data: { status: 'ACTIVE' },
    });

    return count === 1;
  }

  // For adding a member by email: identity and status only, never the password hash.
  findIdAndStatusByEmail(email: string) {
    return this.txHost.tx.account.findUnique({
      where: { email },
      select: { id: true, status: true },
    });
  }

  async existsByEmail(email: string): Promise<boolean> {
    const account = await this.txHost.tx.account.findUnique({
      where: { email },
      select: { id: true },
    });

    return account !== null;
  }
}
