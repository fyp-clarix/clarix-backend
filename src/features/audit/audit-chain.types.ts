// What anchoring a batch found. SENT: broadcast, hash returned. ALREADY_ANCHORED: the contract already holds this
// batch number (an earlier attempt landed before its hash was saved); `matches` says whether the root is ours.
// OUT_OF_ORDER: the contract expects another number (another backend anchored meanwhile, or ours was reset).
export type AnchorSubmitResult =
  | { kind: 'SENT'; txHash: string }
  | { kind: 'ALREADY_ANCHORED'; root: string; matches: boolean }
  | { kind: 'OUT_OF_ORDER'; expected: number };

// PENDING: no receipt yet; a later check decides.
export type AnchorReceiptStatus = 'CONFIRMED' | 'FAILED' | 'PENDING';

// The chain that holds activity-log anchors: Sepolia (ClarixAnchor), or in memory for the e2e suite. Roots are
// 0x-prefixed 32-byte hex. Nothing waits on it inside a business transaction (NFR-06).
export interface AuditChainDriver {
  /** Connects and checks the chain, the contract and that our signer is its recorder; start-up fails here. */
  init(): Promise<void>;
  /** The contract's address, lower-case: batch numbers are counted per contract. */
  readonly contractAddress: string;
  /** The number the contract expects next. */
  nextBatch(): Promise<number>;
  /** Anchors one batch, or reports why it can't; throws when the chain is unreachable or the call is refused. */
  anchor(batchNumber: number, root: string, leafCount: number): Promise<AnchorSubmitResult>;
  receipt(txHash: string): Promise<AnchorReceiptStatus>;
  /** The anchored root of a batch, or null when none is. */
  rootOf(batchNumber: number): Promise<string | null>;
}

export const AUDIT_CHAIN_DRIVER = Symbol('AUDIT_CHAIN_DRIVER');
