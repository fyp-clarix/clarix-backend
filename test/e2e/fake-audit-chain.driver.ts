import { keccak256, toUtf8Bytes } from 'ethers';
import {
  type AuditChainDriver,
  type AuditReceiptStatus,
  type AuditSubmitResult,
  type RecordedAuditEventType,
  toBytes16,
} from '../../src/features/audit/audit-chain.types.js';

type Sent = { activityId: string; eventType: RecordedAuditEventType; payloadHash: string; txHash: string };

// An in-memory ClarixAudit for the e2e suite, which replaces AUDIT_CHAIN_DRIVER with it (helpers.ts). Refuses a
// duplicate like the contract, and can be made unreachable or slow to confirm.
export class FakeAuditChainDriver implements AuditChainDriver {
  /** Every record actually sent, in order. */
  readonly sent: Sent[] = [];
  private readonly records = new Map<string, string>();
  private readonly receipts = new Map<string, AuditReceiptStatus>();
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

  /** The next record is mined but reverts: nothing is recorded. */
  failNext(): void {
    this.failNextReceipt = true;
  }

  reset(): void {
    this.sent.length = 0;
    this.records.clear();
    this.receipts.clear();
    this.down = false;
    this.holding = false;
    this.failNextReceipt = false;
  }

  async submit(activityId: string, eventType: RecordedAuditEventType, payloadHash: string): Promise<AuditSubmitResult> {
    this.check();
    const key = `${toBytes16(activityId)}:${eventType}`;
    const existing = this.records.get(key);
    if (existing) return { kind: 'ALREADY_RECORDED', recordedHash: existing, matches: existing === payloadHash.toLowerCase() };

    const txHash = keccak256(toUtf8Bytes(`fake-audit-${this.sent.length + 1}-${key}`));
    this.sent.push({ activityId, eventType, payloadHash: payloadHash.toLowerCase(), txHash });
    if (this.failNextReceipt) {
      this.failNextReceipt = false;
      this.receipts.set(txHash, 'FAILED');
    } else {
      this.records.set(key, payloadHash.toLowerCase());
      this.receipts.set(txHash, 'CONFIRMED');
    }
    return { kind: 'SENT', txHash };
  }

  async receipt(txHash: string): Promise<AuditReceiptStatus> {
    this.check();
    if (this.holding) return 'PENDING';
    return this.receipts.get(txHash) ?? 'PENDING';
  }

  async recordedHash(activityId: string, eventType: RecordedAuditEventType): Promise<string | null> {
    this.check();
    return this.records.get(`${toBytes16(activityId)}:${eventType}`) ?? null;
  }

  private check(): void {
    if (this.down) throw new Error('The Sepolia network is unreachable (fake)');
  }
}
