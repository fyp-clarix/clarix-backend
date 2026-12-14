// What a receipt wait found. PENDING: no receipt within the wait; a later check decides.
export type ReceiptStatus = 'CONFIRMED' | 'FAILED' | 'PENDING';

// One chain backend: Sepolia, or in memory (development without keys and e2e tests). Amounts are raw
// token units. The driver only signs: callers check permissions before handing it a key.
export interface ChainDriver {
  /** Connects and reads the token's decimals; start-up fails here on a bad RPC URL or the wrong chain. */
  init(): Promise<void>;
  /** TRNSK decimals, known after init. */
  readonly decimals: number;
  balances(address: string): Promise<{ token: bigint; eth: bigint }>;
  /** Tops the sender up with gas if needed, then signs and broadcasts a TRNSK transfer. Returns its hash. */
  sendToken(fromPrivateKey: string, to: string, amount: bigint): Promise<string>;
  waitForReceipt(txHash: string, timeoutMs: number): Promise<ReceiptStatus>;
  /** The receipt as it stands now, without waiting: PENDING while the transaction is not mined. */
  receiptStatus(txHash: string): Promise<ReceiptStatus>;
  /** TRNSK the transaction moved to `to`; 0 when it moved none (verifies an on-ramp delivery). */
  tokenReceived(txHash: string, to: string): Promise<bigint>;
}

export const CHAIN_DRIVER = Symbol('CHAIN_DRIVER');
