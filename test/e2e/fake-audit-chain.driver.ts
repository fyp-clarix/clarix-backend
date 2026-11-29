import { keccak256, toUtf8Bytes } from 'ethers';
import type { AnchorReceiptStatus, AnchorSubmitResult, AuditChainDriver } from '../../src/features/audit/audit-chain.types.js';

type Sent = { batchNumber: number; root: string; leafCount: number; txHash: string };

// An in-memory ClarixAnchor for the e2e suite, which replaces AUDIT_CHAIN_DRIVER with it (helpers.ts). Keeps the
// contract's rules (consecutive batches, never replaced) and can be made unreachable or slow to confirm.
export class FakeAuditChainDriver implements AuditChainDriver {
  readonly contractAddress = '0x00000000000000000000000000000000000a0c40';
  /** Every anchor actually sent, in order. */
  readonly sent: Sent[] = [];
  private readonly roots = new Map<number, string>();
  private readonly receipts = new Map<string, AnchorReceiptStatus>();
  private down = false;
  private holding = false;
  private failNextReceipt = false;

  async init(): Promise<void> {}

  /** Every call throws, as when Sepolia is unreachable. */
  unavailable(down = true): void {
    this.down = down;
  }

  /** Receipts stay PENDING until released. */
  holdReceipts(hold = true): void {
    this.holding = hold;
  }

  /** The next anchor is mined but reverts: nothing is stored. */
  failNext(): void {
    this.failNextReceipt = true;
  }

  /** Anchors a batch directly, as another backend or a lost earlier attempt would have. */
  preAnchor(batchNumber: number, root: string): void {
    this.roots.set(batchNumber, root.toLowerCase());
  }

  reset(): void {
    this.sent.length = 0;
    this.roots.clear();
    this.receipts.clear();
    this.down = false;
    this.holding = false;
    this.failNextReceipt = false;
  }

  async nextBatch(): Promise<number> {
    this.check();
    return this.roots.size;
  }

  async anchor(batchNumber: number, root: string, leafCount: number): Promise<AnchorSubmitResult> {
    this.check();
    const existing = this.roots.get(batchNumber);
    if (existing) return { kind: 'ALREADY_ANCHORED', root: existing, matches: existing === root.toLowerCase() };
    if (batchNumber !== this.roots.size) return { kind: 'OUT_OF_ORDER', expected: this.roots.size };

    const txHash = keccak256(toUtf8Bytes(`fake-anchor-${this.sent.length + 1}-${batchNumber}`));
    this.sent.push({ batchNumber, root: root.toLowerCase(), leafCount, txHash });
    if (this.failNextReceipt) {
      this.failNextReceipt = false;
      this.receipts.set(txHash, 'FAILED');
    } else {
      this.roots.set(batchNumber, root.toLowerCase());
      this.receipts.set(txHash, 'CONFIRMED');
    }
    return { kind: 'SENT', txHash };
  }

  async receipt(txHash: string): Promise<AnchorReceiptStatus> {
    this.check();
    if (this.holding) return 'PENDING';
    return this.receipts.get(txHash) ?? 'PENDING';
  }

  async rootOf(batchNumber: number): Promise<string | null> {
    this.check();
    return this.roots.get(batchNumber) ?? null;
  }

  private check(): void {
    if (this.down) throw new Error('The Sepolia network is unreachable (fake)');
  }
}
