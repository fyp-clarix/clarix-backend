import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { Wallet, keccak256, toUtf8Bytes } from 'ethers';
import type { ChainDriver, ReceiptStatus } from '../../src/features/chain/chain.types.js';

type Transfer = { to: string; amount: bigint; status: ReceiptStatus };
type Unmined = { hash: string; from: string; to: string; amount: bigint };

// An in-memory chain for the e2e suite, which replaces CHAIN_DRIVER with it (helpers.ts). No network, no
// keys: tests fund wallets directly and can force a revert, hold receipts back or take the network away.
export class FakeChainDriver implements ChainDriver {
  readonly decimals = 18;
  private readonly tokens = new Map<string, bigint>();
  private readonly transfers = new Map<string, Transfer>();
  private sent = 0;
  private failNextSend = false;
  private holdingReceipts = false;
  private holdingTransfers = false;
  private readonly unmined: Unmined[] = [];
  private down = false;

  async init(): Promise<void> {}

  /** Gives an address TRNSK, as a completed on-ramp would. */
  fund(address: string, amount: bigint): void {
    this.tokens.set(address.toLowerCase(), this.balanceOf(address) + amount);
  }

  /** A confirmed TRNSK delivery from outside our wallets (Transak's on-ramp), returning its hash. */
  deliver(to: string, amount: bigint): string {
    const hash = keccak256(toUtf8Bytes(`fake-delivery-${++this.sent}`));
    this.fund(to, amount);
    this.transfers.set(hash, { to, amount, status: 'CONFIRMED' });
    return hash;
  }

  /** The next send is mined but reverts: the tokens stay where they were. */
  failNext(): void {
    this.failNextSend = true;
  }

  /** Receipts stay PENDING until released, as when Sepolia is slow. */
  holdReceipts(hold = true): void {
    this.holdingReceipts = hold;
  }

  /**
   * Sends are broadcast but not mined until mineHeld(), as on Sepolia: the tokens stay in the sender's balance and the
   * receipt is PENDING meanwhile. (holdReceipts moves the tokens at once and only holds the receipt back.)
   */
  holdTransfers(hold = true): void {
    this.holdingTransfers = hold;
  }

  /** Mines every held transfer. */
  mineHeld(): void {
    for (const { hash, from, to, amount } of this.unmined.splice(0)) {
      this.tokens.set(from, this.balanceOf(from) - amount);
      this.fund(to, amount);
      this.transfers.set(hash, { to, amount, status: 'CONFIRMED' });
    }
  }

  /** Sends fail before anything is broadcast, as when Sepolia is unreachable. */
  unavailable(down = true): void {
    this.down = down;
  }

  reset(): void {
    this.tokens.clear();
    this.transfers.clear();
    this.failNextSend = false;
    this.holdingReceipts = false;
    this.holdingTransfers = false;
    this.unmined.length = 0;
    this.down = false;
  }

  async balances(address: string): Promise<{ token: bigint; eth: bigint }> {
    return { token: this.balanceOf(address), eth: 0n };
  }

  async sendToken(fromPrivateKey: string, to: string, amount: bigint): Promise<string> {
    if (this.down) throw new ServiceUnavailableException('The Sepolia network is unreachable; try again');
    const from = new Wallet(fromPrivateKey).address;
    if (this.balanceOf(from) < amount) throw new ConflictException('Not enough TRNSK in this wallet');

    const hash = keccak256(toUtf8Bytes(`fake-transfer-${++this.sent}`));
    if (this.failNextSend) {
      this.failNextSend = false;
      this.transfers.set(hash, { to, amount: 0n, status: 'FAILED' });
      return hash;
    }
    if (this.holdingTransfers) {
      this.unmined.push({ hash, from: from.toLowerCase(), to, amount });
      this.transfers.set(hash, { to, amount, status: 'PENDING' });
      return hash;
    }
    this.tokens.set(from.toLowerCase(), this.balanceOf(from) - amount);
    this.fund(to, amount);
    this.transfers.set(hash, { to, amount, status: 'CONFIRMED' });
    return hash;
  }

  async waitForReceipt(txHash: string): Promise<ReceiptStatus> {
    if (this.holdingReceipts) return 'PENDING';
    return this.transfers.get(txHash)?.status ?? 'PENDING';
  }

  async receiptStatus(txHash: string): Promise<ReceiptStatus> {
    if (this.holdingReceipts) return 'PENDING';
    return this.transfers.get(txHash)?.status ?? 'PENDING';
  }

  async tokenReceived(txHash: string, to: string): Promise<bigint> {
    const transfer = this.transfers.get(txHash);
    return transfer?.status === 'CONFIRMED' && transfer.to.toLowerCase() === to.toLowerCase() ? transfer.amount : 0n;
  }

  private balanceOf(address: string): bigint {
    return this.tokens.get(address.toLowerCase()) ?? 0n;
  }
}
