import type { AuditEventType } from '../../generated/prisma/enums.js';

// The contract's event codes (ClarixAudit.ALLOCATION_APPROVED and MISSION_COMPLETED). The other AuditEventType
// values are not recorded in S7 (2026-11-28), so the contract has no code for them.
export const AUDIT_EVENT_CODES = {
  ALLOCATION_APPROVED: 1,
  MISSION_COMPLETED: 2,
} as const satisfies Partial<Record<AuditEventType, number>>;

export type RecordedAuditEventType = keyof typeof AUDIT_EVENT_CODES;

// What a submission found. SENT: broadcast, hash returned. ALREADY_RECORDED: the contract already holds a record for
// this activity and type (an earlier attempt landed before its hash was saved); `matches` says whether it is ours.
export type AuditSubmitResult =
  | { kind: 'SENT'; txHash: string }
  | { kind: 'ALREADY_RECORDED'; recordedHash: string; matches: boolean };

// PENDING: no receipt yet; a later check decides.
export type AuditReceiptStatus = 'CONFIRMED' | 'FAILED' | 'PENDING';

// The chain that holds audit records: Sepolia, or in memory for the e2e suite. Ids are Clarix UUIDs and hashes
// 0x-prefixed 32-byte hex. Callers never wait on it inside a business transaction (NFR-06).
export interface AuditChainDriver {
  /** Connects and checks the chain, the contract and that our signer is its recorder; start-up fails here. */
  init(): Promise<void>;
  /** Records one fact, or reports that it already is; throws when the chain is unreachable or the call is refused. */
  submit(activityId: string, eventType: RecordedAuditEventType, payloadHash: string): Promise<AuditSubmitResult>;
  receipt(txHash: string): Promise<AuditReceiptStatus>;
  /** The payload hash recorded for this activity and type, or null when none is. */
  recordedHash(activityId: string, eventType: RecordedAuditEventType): Promise<string | null>;
}

export const AUDIT_CHAIN_DRIVER = Symbol('AUDIT_CHAIN_DRIVER');

/** A Clarix UUID as the contract's bytes16. */
export function toBytes16(uuid: string): string {
  const hex = uuid.replace(/-/g, '').toLowerCase();
  if (!/^[0-9a-f]{32}$/.test(hex)) throw new Error(`Not a UUID: ${uuid}`);
  return `0x${hex}`;
}
