import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Wallet } from 'ethers';
import crypto from 'node:crypto';
import type { Env } from '../../config/index.js';
import { Prisma } from '../../generated/prisma/client.js';
import { ChainService } from '../chain/chain.service.js';
import { z } from 'zod';
import type { WalletResponseDto } from './dto/wallet-response.dto.js';
import { toWalletResponse } from './wallet.mappers.js';
import { WalletRepository, type WalletView } from './wallet.repository.js';
import {
  generatedWalletSchema,
  walletAddressSchema,
  type EncryptedPayload,
  type GeneratedWallet,
} from './wallet.types.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

@Injectable()
export class WalletService {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly repository: WalletRepository,
    private readonly chain: ChainService,
  ) {}

  generateWallet(): GeneratedWallet {
    // generate the key pair
    const { privateKey, address } = Wallet.createRandom();

    // encrypt the private key using the master key
    const encryptedPrivateKey = this.encryptPrivateKey(privateKey);

    return {
      encryptedPrivateKey,
      keyVersion: this.config.getOrThrow('MASTER_KEY_VERSION', { infer: true }),
      address,
    };
  }

  // Generate key material before opening the account-registration transaction.
  async createPersonalWallet(
    accountId: string,
    generatedWallet: GeneratedWallet,
  ) {
    const ownerId = z.uuid().parse(accountId);

    try {
      return await this.repository.create({
        account: { connect: { id: ownerId } },
        ...this.toStoredWallet(generatedWallet),
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw new ConflictException(
          'A wallet already exists for this account or address',
        );
      }
      throw error;
    }
  }

  /**
   * The columns of a new wallet row, for an owner created in the same insert (an organization's wallet is
   * created with the organization, 2026-11-26). Generate the wallet before opening the transaction.
   */
  toStoredWallet(generatedWallet: GeneratedWallet) {
    const { address, keyVersion, encryptedPrivateKey } = generatedWalletSchema.parse(generatedWallet);
    const { iv, encryptedKey, authTag } = encryptedPrivateKey;
    return {
      address,
      network: 'SEPOLIA' as const,
      keyVersion,
      // Database format: nonce(12 bytes) || ciphertext || authentication tag(16 bytes).
      encryptedPrivateKey: Buffer.concat([Buffer.from(iv, 'hex'), Buffer.from(encryptedKey, 'hex'), Buffer.from(authTag, 'hex')]),
    };
  }

  /** The signed-in account's own wallet, with balances read from the chain. */
  async getMine(accountId: string): Promise<WalletResponseDto> {
    const wallet = await this.repository.findByAccountId(z.uuid().parse(accountId));
    if (!wallet) throw new NotFoundException('Your account has no wallet');
    return this.describe(wallet);
  }

  /** An organization's wallet; @OrgRoles has checked the caller is one of its ORG_ADMINs or LEAD_COORDINATORs. */
  async getOrganization(organizationId: string): Promise<WalletResponseDto> {
    const wallet = await this.repository.findByOrganizationId(z.uuid().parse(organizationId));
    if (!wallet) throw new NotFoundException('This organization has no wallet yet');
    return this.describe(wallet);
  }

  findById(id: string) {
    return this.repository.findById(z.uuid().parse(id));
  }

  findByAccountId(accountId: string) {
    return this.repository.findByAccountId(z.uuid().parse(accountId));
  }

  findByAddress(address: string) {
    return this.repository.findByAddress(walletAddressSchema.parse(address));
  }

  /**
   * Signs a TRNSK transfer from one of our wallets and returns its hash. Callers check first that the
   * requester may move this wallet's tokens and log the transfer themselves; this only signs. The key is
   * decrypted here, used once and never returned or logged.
   */
  async sendFrom(walletId: string, to: string, amount: string): Promise<string> {
    const wallet = await this.repository.findSigningKey(z.uuid().parse(walletId));
    if (!wallet) throw new NotFoundException('Wallet not found');
    const privateKey = this.decryptPrivateKey(wallet.encryptedPrivateKey, wallet.keyVersion);
    return this.chain.sendToken(privateKey, walletAddressSchema.parse(to), amount);
  }

  /**
   * The wallet's balances, its TRNSK less what its withdrawals under way will still take (2026-12-14). A withdrawal's
   * deposit is sent only once Transak asks for it, and is mined after that; until then the chain still shows the
   * tokens, so the balance looked undeducted after Withdraw and the same tokens could be withdrawn or donated twice.
   * A deposit already mined is on-chain and not counted again; a reverted one left the tokens where they were.
   */
  async spendable(wallet: { id: string; address: string }): Promise<{ trnsk: string; eth: string }> {
    const [balances, pending] = await Promise.all([this.chain.balances(wallet.address), this.repository.findPendingWithdrawals(wallet.id)]);
    let reserved = 0n;
    for (const order of pending) {
      if (order.depositTxHash && (await this.chain.receiptStatus(order.depositTxHash)) !== 'PENDING') continue;
      reserved += this.chain.toUnits(order.tokenAmount!.toFixed());
    }
    if (reserved === 0n) return balances;
    const left = this.chain.toUnits(balances.trnsk) - reserved;
    return { ...balances, trnsk: this.chain.fromUnits(left > 0n ? left : 0n) };
  }

  private async describe(wallet: WalletView): Promise<WalletResponseDto> {
    const [balances, history] = await Promise.all([this.spendable(wallet), this.repository.findHistory(wallet.id)]);
    return toWalletResponse(wallet, balances, history);
  }

  /**
   * Encrypts a private key string using AES-256-GCM
   * @param privateKey The raw private key
   */
  private encryptPrivateKey(privateKey: string): EncryptedPayload {
    // 1. Generate a cryptographically secure random 12-byte IV
    const iv = crypto.randomBytes(IV_LENGTH);

    // 2. Initialize the cipher, pass the MASTER_KEY as encryption key
    const masterKey = Buffer.from(
      this.config.getOrThrow('MASTER_KEY', { infer: true }),
      'base64',
    );
    const cipher = crypto.createCipheriv(ALGORITHM, masterKey, iv);

    // 3. Encrypt the data
    let encrypted = cipher.update(privateKey, 'utf8', 'hex');
    encrypted += cipher.final('hex');

    // 4. Retrieve the mandatory authentication tag generated by GCM
    const authTag = cipher.getAuthTag().toString('hex');

    return {
      iv: iv.toString('hex'),
      encryptedKey: encrypted,
      authTag: authTag,
    };
  }

  // The reverse of encryptPrivateKey, from the database format nonce(12) || ciphertext || tag(16).
  private decryptPrivateKey(stored: Uint8Array, keyVersion: number): string {
    // One master key so far; a key from another version would decrypt to garbage or fail the tag check.
    if (keyVersion !== this.config.getOrThrow('MASTER_KEY_VERSION', { infer: true })) {
      throw new Error(`Wallet key version ${keyVersion} has no master key`);
    }
    const bytes = Buffer.from(stored);
    const iv = bytes.subarray(0, IV_LENGTH);
    const authTag = bytes.subarray(bytes.length - AUTH_TAG_LENGTH);
    const encryptedKey = bytes.subarray(IV_LENGTH, bytes.length - AUTH_TAG_LENGTH);

    const masterKey = Buffer.from(this.config.getOrThrow('MASTER_KEY', { infer: true }), 'base64');
    const decipher = crypto.createDecipheriv(ALGORITHM, masterKey, iv);
    decipher.setAuthTag(authTag);
    // encryptPrivateKey stored the hex text of the key, so the plaintext is that text.
    return Buffer.concat([decipher.update(encryptedKey), decipher.final()]).toString('utf8');
  }
}
