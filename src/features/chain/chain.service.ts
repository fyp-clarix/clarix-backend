import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { formatEther, formatUnits, isError, parseUnits } from 'ethers';
import type { Env } from '../../config/index.js';
import { CHAIN_DRIVER, type ChainDriver, type ReceiptStatus } from './chain.types.js';

// Drops the zeros formatUnits leaves: "150.0" -> "150", "0.50" -> "0.5", as amounts are stored.
const trim = (amount: string) => (amount.includes('.') ? amount.replace(/\.?0+$/, '') : amount);

// The one entry point to the chain. It speaks in decimal strings, as amounts are stored; the driver
// speaks in raw token units. Callers never see which driver is in use.
@Injectable()
export class ChainService {
  private readonly receiptTimeoutMs: number;

  constructor(
    @Inject(CHAIN_DRIVER) private readonly driver: ChainDriver,
    config: ConfigService<Env, true>,
  ) {
    this.receiptTimeoutMs = config.get('DONATION_RECEIPT_TIMEOUT_MS', { infer: true });
  }

  /** "150.5" -> raw units; refuses more decimal places than the token has. */
  toUnits(amount: string): bigint {
    try {
      return parseUnits(amount, this.driver.decimals);
    } catch (error) {
      if (isError(error, 'NUMERIC_FAULT') || isError(error, 'INVALID_ARGUMENT')) {
        throw new BadRequestException(`TRNSK amounts have at most ${this.driver.decimals} decimal places`);
      }
      throw error;
    }
  }

  fromUnits(units: bigint): string {
    return trim(formatUnits(units, this.driver.decimals));
  }

  async balances(address: string): Promise<{ trnsk: string; eth: string }> {
    const { token, eth } = await this.driver.balances(address);
    return { trnsk: this.fromUnits(token), eth: trim(formatEther(eth)) };
  }

  /** Signs and broadcasts; the caller has checked who may move this wallet's tokens. */
  sendToken(privateKey: string, to: string, amount: string): Promise<string> {
    return this.driver.sendToken(privateKey, to, this.toUnits(amount));
  }

  waitForReceipt(txHash: string, timeoutMs = this.receiptTimeoutMs): Promise<ReceiptStatus> {
    return this.driver.waitForReceipt(txHash, timeoutMs);
  }

  receiptStatus(txHash: string): Promise<ReceiptStatus> {
    return this.driver.receiptStatus(txHash);
  }

  async tokenReceived(txHash: string, to: string): Promise<string> {
    return this.fromUnits(await this.driver.tokenReceived(txHash, to));
  }
}
