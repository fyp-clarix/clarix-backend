import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { PrismaService } from "../../prisma/prisma.service.js";
import { Prisma } from "../../generated/prisma/client.js";

const accountView = {
  id: true,
  email: true,
  platformRole: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.AccountSelect;

@Injectable()
export class AccountRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  findById(id: string) {
    return this.txHost.tx.account.findUnique({
      where: { id },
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
