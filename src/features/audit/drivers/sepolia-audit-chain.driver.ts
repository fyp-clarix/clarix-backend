import { Logger } from '@nestjs/common';
import { Contract, JsonRpcProvider, NonceManager, Wallet, ZeroHash, isError } from 'ethers';
import { ChainNetwork } from '../../../generated/prisma/enums.js';
import { CHAIN_IDS } from '../../chain/chain.networks.js';
import { CLARIX_ANCHOR_V2_ABI, clarixAnchorInterface } from '../abi/clarix-anchor.v2.js';
import type { AnchorReceiptStatus, AnchorSubmitResult, AuditChainDriver } from '../audit-chain.types.js';

const SEPOLIA_CHAIN_ID = CHAIN_IDS[ChainNetwork.SEPOLIA];
// Foundry's local EVM priced contract creation at a sixth of Sepolia's; the node's own estimate is used, with
// headroom for the fee moving between the estimate and the send.
const GAS_HEADROOM_PERCENT = 150n;
const FEE_HEADROOM_PERCENT = 130n;

export type SepoliaAuditChainOptions = {
  rpcUrl: string;
  signerPrivateKey: string;
  contractAddress: string;
};

// The ClarixAnchor contract on Sepolia. Refuses to start on any other chain, without a contract at the address, or
// when our signer is not its recorder, so a wrong key or address fails at start-up, not on the first anchor.
export class SepoliaAuditChainDriver implements AuditChainDriver {
  private readonly logger = new Logger(SepoliaAuditChainDriver.name);
  private readonly provider: JsonRpcProvider;
  // Serialises the signer's nonces.
  private readonly signer: NonceManager;
  private readonly contract: Contract;
  readonly contractAddress: string;

  constructor(options: SepoliaAuditChainOptions) {
    this.provider = new JsonRpcProvider(options.rpcUrl, undefined, { staticNetwork: true });
    this.signer = new NonceManager(new Wallet(options.signerPrivateKey, this.provider));
    this.contract = new Contract(options.contractAddress, CLARIX_ANCHOR_V2_ABI, this.signer);
    this.contractAddress = options.contractAddress.toLowerCase();
  }

  async init(): Promise<void> {
    const { chainId } = await this.provider.getNetwork();
    if (chainId !== SEPOLIA_CHAIN_ID) throw new Error(`SEPOLIA_RPC_URL points at chain ${chainId}, not Sepolia (${SEPOLIA_CHAIN_ID})`);
    if ((await this.provider.getCode(this.contractAddress)) === '0x') {
      throw new Error(`No contract at AUDIT_CONTRACT_ADDRESS ${this.contractAddress} on Sepolia`);
    }

    const signer = await this.signer.getAddress();
    const recorder = (await this.contract.getFunction('recorder')()) as string;
    if (recorder.toLowerCase() !== signer.toLowerCase()) {
      throw new Error(`AUDIT_SIGNER_PRIVATE_KEY is ${signer}, but the anchor contract's recorder is ${recorder}`);
    }
    const [balance, next] = await Promise.all([this.provider.getBalance(signer), this.nextBatch()]);
    this.logger.log(`Audit chain ready: ClarixAnchor ${this.contractAddress}, next batch ${next}; recorder ${signer} holds ${balance} wei`);
  }

  async nextBatch(): Promise<number> {
    return this.rpc(async () => Number((await this.contract.getFunction('nextBatch')()) as bigint));
  }

  async anchor(batchNumber: number, root: string, leafCount: number): Promise<AnchorSubmitResult> {
    return this.rpc(async () => {
      // An earlier attempt may have landed before its hash was saved: never anchor the same batch twice.
      const existing = await this.readRoot(batchNumber);
      if (existing) return { kind: 'ALREADY_ANCHORED', root: existing, matches: existing === root.toLowerCase() };
      const expected = await this.nextBatch();
      if (expected !== batchNumber) return { kind: 'OUT_OF_ORDER', expected };

      const send = this.contract.getFunction('anchor');
      let gasLimit: bigint;
      try {
        gasLimit = ((await send.estimateGas(batchNumber, root, leafCount)) * GAS_HEADROOM_PERCENT) / 100n;
      } catch (error) {
        const reason = this.revertReason(error);
        if (reason) throw new Error(`The anchor contract refused batch ${batchNumber} (${reason})`);
        throw error;
      }

      const fees = await this.provider.getFeeData();
      const maxFeePerGas = ((fees.maxFeePerGas ?? fees.gasPrice ?? 0n) * FEE_HEADROOM_PERCENT) / 100n;
      try {
        const tx = await send(batchNumber, root, leafCount, { gasLimit, maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas ?? undefined });
        return { kind: 'SENT', txHash: (tx.hash as string).toLowerCase() };
      } catch (error) {
        // A failed send may leave the nonce manager ahead of the chain.
        this.signer.reset();
        if (isError(error, 'INSUFFICIENT_FUNDS')) {
          this.logger.error('The audit signer has run out of Sepolia ETH; refill it from a faucet');
          throw new Error('Anchoring is paused: the audit signer has no Sepolia ETH');
        }
        throw error;
      }
    });
  }

  async receipt(txHash: string): Promise<AnchorReceiptStatus> {
    return this.rpc(async () => {
      const receipt = await this.provider.getTransactionReceipt(txHash);
      if (!receipt) return 'PENDING';
      return receipt.status === 1 ? 'CONFIRMED' : 'FAILED';
    });
  }

  async rootOf(batchNumber: number): Promise<string | null> {
    return this.rpc(() => this.readRoot(batchNumber));
  }

  private async readRoot(batchNumber: number): Promise<string | null> {
    const root = ((await this.contract.getFunction('rootOf')(batchNumber)) as string).toLowerCase();
    return root === ZeroHash ? null : root;
  }

  // The contract's custom error name, when the error is a revert carrying one.
  private revertReason(error: unknown): string | null {
    if (!isError(error, 'CALL_EXCEPTION') || !error.data) return null;
    try {
      return clarixAnchorInterface.parseError(error.data)?.name ?? 'unknown revert';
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
