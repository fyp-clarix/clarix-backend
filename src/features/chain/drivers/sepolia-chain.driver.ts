import { ConflictException, Logger, ServiceUnavailableException } from '@nestjs/common';
import { Contract, JsonRpcProvider, NonceManager, Wallet, isError } from 'ethers';
import { ChainNetwork } from '../../../generated/prisma/enums.js';
import { ERC20_ABI, erc20Interface } from '../abi/erc20.js';
import { CHAIN_IDS } from '../chain.networks.js';
import type { ChainDriver, ReceiptStatus } from '../chain.types.js';

const SEPOLIA_CHAIN_ID = CHAIN_IDS[ChainNetwork.SEPOLIA];
// Fees can rise between the estimate and the send; this much headroom keeps a top-up sufficient.
const FEE_HEADROOM_PERCENT = 130n;
const TOP_UP_TIMEOUT_MS = 120_000;

export type SepoliaChainOptions = {
  rpcUrl: string;
  gasWalletPrivateKey: string;
  tokenAddress: string;
};

// Real Sepolia testnet transactions through ethers. Refuses to start on any other chain, so a wrong
// RPC URL can never reach mainnet.
export class SepoliaChainDriver implements ChainDriver {
  private readonly logger = new Logger(SepoliaChainDriver.name);
  private readonly provider: JsonRpcProvider;
  private readonly token: Contract;
  // Serialises the gas wallet's nonces, so two top-ups at once don't collide.
  private readonly gasWallet: NonceManager;
  // One send at a time per sender, so two transfers from one wallet don't race on its nonce or its gas.
  private readonly senders = new Map<string, Promise<unknown>>();
  private tokenDecimals: number | null = null;

  constructor(private readonly options: SepoliaChainOptions) {
    // staticNetwork: no network re-detection on every call; init checks the chain once.
    this.provider = new JsonRpcProvider(options.rpcUrl, undefined, { staticNetwork: true });
    this.token = new Contract(options.tokenAddress, ERC20_ABI, this.provider);
    this.gasWallet = new NonceManager(new Wallet(options.gasWalletPrivateKey, this.provider));
  }

  get decimals(): number {
    if (this.tokenDecimals === null) throw new Error('SepoliaChainDriver used before init()');
    return this.tokenDecimals;
  }

  async init(): Promise<void> {
    const { chainId } = await this.provider.getNetwork();
    if (chainId !== SEPOLIA_CHAIN_ID) throw new Error(`SEPOLIA_RPC_URL points at chain ${chainId}, not Sepolia (${SEPOLIA_CHAIN_ID})`);
    this.tokenDecimals = Number(await this.token.getFunction('decimals')());

    const gasAddress = await this.gasWallet.getAddress();
    const gasBalance = await this.provider.getBalance(gasAddress);
    this.logger.log(`Sepolia ready: TRNSK has ${this.tokenDecimals} decimals; gas wallet ${gasAddress} holds ${gasBalance} wei`);
  }

  async balances(address: string): Promise<{ token: bigint; eth: bigint }> {
    return this.rpc(async () => {
      const [token, eth] = await Promise.all([this.token.getFunction('balanceOf')(address) as Promise<bigint>, this.provider.getBalance(address)]);
      return { token, eth };
    });
  }

  async sendToken(fromPrivateKey: string, to: string, amount: bigint): Promise<string> {
    const sender = new Wallet(fromPrivateKey, this.provider);
    return this.oneAtATime(sender.address.toLowerCase(), () =>
      this.rpc(async () => {
        const tokenBalance = (await this.token.getFunction('balanceOf')(sender.address)) as bigint;
        if (tokenBalance < amount) throw new ConflictException('Not enough TRNSK in this wallet');

        const token = this.token.connect(sender) as Contract;
        const gasLimit = await token.getFunction('transfer').estimateGas(to, amount);
        const fees = await this.provider.getFeeData();
        const maxFeePerGas = ((fees.maxFeePerGas ?? fees.gasPrice ?? 0n) * FEE_HEADROOM_PERCENT) / 100n;
        const maxPriorityFeePerGas = fees.maxPriorityFeePerGas ?? undefined;
        await this.topUpGas(sender.address, gasLimit * maxFeePerGas);

        const tx = await token.getFunction('transfer')(to, amount, { gasLimit, maxFeePerGas, maxPriorityFeePerGas });
        return tx.hash as string;
      }),
    );
  }

  async waitForReceipt(txHash: string, timeoutMs: number): Promise<ReceiptStatus> {
    try {
      const receipt = await this.provider.waitForTransaction(txHash, 1, timeoutMs);
      if (!receipt) return 'PENDING';
      return receipt.status === 1 ? 'CONFIRMED' : 'FAILED';
    } catch (error) {
      // Not mined within the wait: the sweep looks again later.
      if (isError(error, 'TIMEOUT')) return 'PENDING';
      throw this.unreachable(error);
    }
  }

  async receiptStatus(txHash: string): Promise<ReceiptStatus> {
    return this.rpc(async () => {
      const receipt = await this.provider.getTransactionReceipt(txHash);
      if (!receipt) return 'PENDING';
      return receipt.status === 1 ? 'CONFIRMED' : 'FAILED';
    });
  }

  async tokenReceived(txHash: string, to: string): Promise<bigint> {
    return this.rpc(async () => {
      const receipt = await this.provider.getTransactionReceipt(txHash);
      if (!receipt || receipt.status !== 1) return 0n;

      const tokenAddress = this.options.tokenAddress.toLowerCase();
      let received = 0n;
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== tokenAddress) continue;
        const parsed = erc20Interface.parseLog(log);
        if (parsed?.name === 'Transfer' && (parsed.args.to as string).toLowerCase() === to.toLowerCase()) {
          received += parsed.args.value as bigint;
        }
      }
      return received;
    });
  }

  // Sends the sender enough Sepolia ETH for one transfer at the estimated fee, and waits until it lands.
  private async topUpGas(address: string, needed: bigint): Promise<void> {
    const balance = await this.provider.getBalance(address);
    if (balance >= needed) return;

    try {
      const tx = await this.gasWallet.sendTransaction({ to: address, value: needed - balance });
      const receipt = await tx.wait(1, TOP_UP_TIMEOUT_MS);
      if (receipt?.status !== 1) throw new ServiceUnavailableException('The gas top-up failed; try again');
      this.logger.log(`Topped up ${address} with ${needed - balance} wei of gas (${tx.hash})`);
    } catch (error) {
      // A failed send may leave the nonce manager ahead of the chain.
      this.gasWallet.reset();
      if (isError(error, 'INSUFFICIENT_FUNDS')) {
        this.logger.error('The gas wallet has run out of Sepolia ETH; refill it from a faucet');
        throw new ServiceUnavailableException('Payments are paused: the platform gas wallet is empty');
      }
      throw error;
    }
  }

  private async oneAtATime<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = this.senders.get(key) ?? Promise.resolve();
    const current = previous.catch(() => undefined).then(work);
    this.senders.set(key, current);
    try {
      return await current;
    } finally {
      if (this.senders.get(key) === current) this.senders.delete(key);
    }
  }

  // HTTP exceptions pass through; a revert is a refusal; anything else from the RPC is an outage.
  private async rpc<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof ConflictException || error instanceof ServiceUnavailableException) throw error;
      if (isError(error, 'CALL_EXCEPTION')) throw new ConflictException('The token transfer was refused by the contract');
      throw this.unreachable(error);
    }
  }

  private unreachable(error: unknown): ServiceUnavailableException {
    // The message may carry the RPC URL, whose path holds the provider key: log the code only.
    const code = typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : 'unknown';
    this.logger.warn(`Sepolia RPC call failed (${code})`);
    return new ServiceUnavailableException('The Sepolia network is unreachable; try again');
  }
}
