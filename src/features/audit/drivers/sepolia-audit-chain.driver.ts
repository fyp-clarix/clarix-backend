import { Logger } from '@nestjs/common';
import { Contract, JsonRpcProvider, NonceManager, Wallet, ZeroHash, isError } from 'ethers';
import { ChainNetwork } from '../../../generated/prisma/enums.js';
import { CHAIN_IDS } from '../../chain/chain.networks.js';
import { CLARIX_AUDIT_V1_ABI, clarixAuditInterface } from '../abi/clarix-audit.v1.js';
import {
  AUDIT_EVENT_CODES,
  type AuditChainDriver,
  type AuditReceiptStatus,
  type AuditSubmitResult,
  type RecordedAuditEventType,
  toBytes16,
} from '../audit-chain.types.js';

const SEPOLIA_CHAIN_ID = CHAIN_IDS[ChainNetwork.SEPOLIA];
// Foundry's local EVM priced the deployment at a sixth of Sepolia's; the node's own estimate is used, with headroom
// for state growth between the estimate and the send.
const GAS_HEADROOM_PERCENT = 150n;
const FEE_HEADROOM_PERCENT = 130n;

export type SepoliaAuditChainOptions = {
  rpcUrl: string;
  signerPrivateKey: string;
  contractAddress: string;
};

// The ClarixAudit contract on Sepolia. Refuses to start on any other chain, without a contract at the address, or
// when our signer is not its recorder, so a wrong key or address fails at start-up, not on the first record.
export class SepoliaAuditChainDriver implements AuditChainDriver {
  private readonly logger = new Logger(SepoliaAuditChainDriver.name);
  private readonly provider: JsonRpcProvider;
  // Serialises the signer's nonces across concurrent submissions.
  private readonly signer: NonceManager;
  private readonly contract: Contract;

  constructor(private readonly options: SepoliaAuditChainOptions) {
    this.provider = new JsonRpcProvider(options.rpcUrl, undefined, { staticNetwork: true });
    this.signer = new NonceManager(new Wallet(options.signerPrivateKey, this.provider));
    this.contract = new Contract(options.contractAddress, CLARIX_AUDIT_V1_ABI, this.signer);
  }

  async init(): Promise<void> {
    const { chainId } = await this.provider.getNetwork();
    if (chainId !== SEPOLIA_CHAIN_ID) throw new Error(`SEPOLIA_RPC_URL points at chain ${chainId}, not Sepolia (${SEPOLIA_CHAIN_ID})`);
    if ((await this.provider.getCode(this.options.contractAddress)) === '0x') {
      throw new Error(`No contract at AUDIT_CONTRACT_ADDRESS ${this.options.contractAddress} on Sepolia`);
    }

    const signer = await this.signer.getAddress();
    const recorder = (await this.contract.getFunction('recorder')()) as string;
    if (recorder.toLowerCase() !== signer.toLowerCase()) {
      throw new Error(`AUDIT_SIGNER_PRIVATE_KEY is ${signer}, but the audit contract's recorder is ${recorder}`);
    }
    const balance = await this.provider.getBalance(signer);
    this.logger.log(`Audit chain ready: ClarixAudit ${this.options.contractAddress}; recorder ${signer} holds ${balance} wei`);
  }

  async submit(activityId: string, eventType: RecordedAuditEventType, payloadHash: string): Promise<AuditSubmitResult> {
    const id = toBytes16(activityId);
    const code = AUDIT_EVENT_CODES[eventType];
    return this.rpc(async () => {
      // An earlier attempt may have landed before its hash was saved: never send the same record twice.
      const existing = await this.readRecorded(id, code);
      if (existing) return { kind: 'ALREADY_RECORDED', recordedHash: existing, matches: existing === payloadHash.toLowerCase() };

      const record = this.contract.getFunction('record');
      let gasLimit: bigint;
      try {
        gasLimit = ((await record.estimateGas(id, code, payloadHash)) * GAS_HEADROOM_PERCENT) / 100n;
      } catch (error) {
        // A record that would revert names its reason here; a duplicate is the only one the worker expects.
        const reason = this.revertReason(error);
        if (reason === 'AlreadyRecorded') {
          const recorded = (await this.readRecorded(id, code))!;
          return { kind: 'ALREADY_RECORDED', recordedHash: recorded, matches: recorded === payloadHash.toLowerCase() };
        }
        if (reason) throw new Error(`The audit contract refused the record (${reason})`);
        throw error;
      }

      const fees = await this.provider.getFeeData();
      const maxFeePerGas = ((fees.maxFeePerGas ?? fees.gasPrice ?? 0n) * FEE_HEADROOM_PERCENT) / 100n;
      try {
        const tx = await record(id, code, payloadHash, { gasLimit, maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas ?? undefined });
        return { kind: 'SENT', txHash: (tx.hash as string).toLowerCase() };
      } catch (error) {
        // A failed send may leave the nonce manager ahead of the chain.
        this.signer.reset();
        if (isError(error, 'INSUFFICIENT_FUNDS')) {
          this.logger.error('The audit signer has run out of Sepolia ETH; refill it from a faucet');
          throw new Error('Audit records are paused: the audit signer has no Sepolia ETH');
        }
        throw error;
      }
    });
  }

  async receipt(txHash: string): Promise<AuditReceiptStatus> {
    return this.rpc(async () => {
      const receipt = await this.provider.getTransactionReceipt(txHash);
      if (!receipt) return 'PENDING';
      return receipt.status === 1 ? 'CONFIRMED' : 'FAILED';
    });
  }

  async recordedHash(activityId: string, eventType: RecordedAuditEventType): Promise<string | null> {
    return this.rpc(() => this.readRecorded(toBytes16(activityId), AUDIT_EVENT_CODES[eventType]));
  }

  private async readRecorded(id: string, code: number): Promise<string | null> {
    const hash = ((await this.contract.getFunction('recordedHash')(id, code)) as string).toLowerCase();
    return hash === ZeroHash ? null : hash;
  }

  // The contract's custom error name, when the error is a revert carrying one.
  private revertReason(error: unknown): string | null {
    if (!isError(error, 'CALL_EXCEPTION') || !error.data) return null;
    try {
      return clarixAuditInterface.parseError(error.data)?.name ?? 'unknown revert';
    } catch {
      return 'unknown revert';
    }
  }

  // Errors leave as plain Errors for the worker to retry. The RPC URL holds the provider key: log the code only.
  private async rpc<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (isError(error, 'CALL_EXCEPTION') || !(typeof error === 'object' && error !== null && 'code' in error)) throw error;
      this.logger.warn(`Audit chain call failed (${String(error.code)})`);
      throw new Error(`The Sepolia network is unreachable (${String(error.code)})`);
    }
  }
}
