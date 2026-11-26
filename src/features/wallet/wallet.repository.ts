import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

export const walletView = {
  id: true,
  accountId: true,
  organizationId: true,
  address: true,
  network: true,
  createdAt: true,
} satisfies Prisma.WalletSelect;

export type WalletView = Prisma.WalletGetPayload<{ select: typeof walletView }>;

@Injectable()
export class WalletRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  create(data: Prisma.WalletCreateInput) {
    return this.txHost.tx.wallet.create({ data, select: walletView });
  }

  findById(id: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { id },
      select: walletView,
    });
  }

  findByAccountId(accountId: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { accountId },
      select: walletView,
    });
  }

  findByAddress(address: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { address },
      select: walletView,
    });
  }

  // The only read of a wallet's encrypted key, for WalletService.sendFrom; walletView never includes it.
  findSigningKey(id: string) {
    return this.txHost.tx.wallet.findUnique({
      where: { id },
      select: { encryptedPrivateKey: true, keyVersion: true },
    });
  }
}
