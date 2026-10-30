import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";

export const accountView = {
  id: true,
  email: true,
  displayName: true,
  phone: true,
  platformRole: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AccountSelect;

export type AccountView = Prisma.AccountGetPayload<{ select: typeof accountView }>;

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

  async existsByEmail(email: string): Promise<boolean> {
    const account = await this.txHost.tx.account.findUnique({
      where: { email },
      select: { id: true },
    });

    return account !== null;
  }
}
