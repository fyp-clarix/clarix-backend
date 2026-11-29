import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Wallet } from 'ethers';
import type { Env } from '../../config/index.js';
import { ChainService } from '../chain/chain.service.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import { recipients } from '../notification/recipients.js';
import type { healthChecks } from './system-health.notification.js';
import { SystemHealthRepository } from './system-health.repository.js';

type Check = (typeof healthChecks)[number];

const HOUR = 60 * 60_000;
// Below these, the wallet can pay for only a few more transactions (Sepolia ETH, gas only).
const GAS_WALLET_MIN_ETH = 0.05;
const AUDIT_SIGNER_MIN_ETH = 0.01;
// Refused widget links in the last hour before Transak counts as refusing, not one bad request.
const TRANSAK_REFUSALS = 3;

// A fixed subject per check, so the admin's list can group an alert's repeats.
const SUBJECT: Record<Check, string> = {
  ANCHORING_STALLED: '00000000-0000-4000-8000-000000000001',
  GAS_WALLET_LOW: '00000000-0000-4000-8000-000000000002',
  AUDIT_SIGNER_LOW: '00000000-0000-4000-8000-000000000003',
  TRANSAK_REFUSING: '00000000-0000-4000-8000-000000000004',
};

/**
 * Alerts the system admins (S8) when the platform can't do its own work: anchoring stuck, a gas or audit
 * wallet running dry, or Transak refusing orders. No activity-log entry: each alert's key is the check and
 * the day, so an unresolved problem is raised once a day. Run by SystemHealthWorker; e2e tests call check.
 */
@Injectable()
export class SystemHealthService {
  private readonly logger = new Logger(SystemHealthService.name);

  constructor(
    private readonly repository: SystemHealthRepository,
    private readonly chainService: ChainService,
    private readonly domainEvents: DomainEventService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async check(now = new Date()): Promise<Check[]> {
    const raised: Check[] = [];
    const raise = async (check: Check, detail: string) => {
      await this.domainEvents.emit({
        notify: [
          {
            type: 'SYSTEM_HEALTH_ALERT',
            to: [recipients.systemAdmins],
            subjectType: 'SystemHealth',
            subjectId: SUBJECT[check],
            params: { check, detail },
            sourceKey: `health:${check}:${now.toISOString().slice(0, 10)}`,
          },
        ],
      });
      raised.push(check);
    };

    const stalled = await this.repository.stalledAnchorBatches(new Date(now.getTime() - HOUR));
    if (stalled > 0) await raise('ANCHORING_STALLED', `${stalled} anchor batch(es) still not on Sepolia after an hour of retries`);

    const refused = await this.repository.refusedTransakOrders(new Date(now.getTime() - HOUR));
    if (refused >= TRANSAK_REFUSALS) await raise('TRANSAK_REFUSING', `Transak refused ${refused} widget requests in the last hour`);

    // Only where the real chain runs: the e2e suite has no gas wallet or audit signer.
    if (this.config.get('CHAIN_DRIVER', { infer: true }) === 'sepolia') {
      const low = await this.lowEth('GAS_WALLET_PRIVATE_KEY', GAS_WALLET_MIN_ETH);
      if (low) await raise('GAS_WALLET_LOW', `The gas wallet holds ${low} Sepolia ETH`);
    }
    if (this.config.get('AUDIT_CHAIN_DRIVER', { infer: true }) === 'sepolia') {
      const low = await this.lowEth('AUDIT_SIGNER_PRIVATE_KEY', AUDIT_SIGNER_MIN_ETH);
      if (low) await raise('AUDIT_SIGNER_LOW', `The audit signer holds ${low} Sepolia ETH`);
    }
    return raised;
  }

  // The wallet's ETH when below the minimum; null when enough, or when the balance can't be read now.
  private async lowEth(key: 'GAS_WALLET_PRIVATE_KEY' | 'AUDIT_SIGNER_PRIVATE_KEY', minimum: number): Promise<string | null> {
    const privateKey = this.config.get(key, { infer: true });
    if (!privateKey) return null;
    try {
      const { eth } = await this.chainService.balances(new Wallet(privateKey).address);
      return Number(eth) < minimum ? eth : null;
    } catch (error) {
      this.logger.warn(`Could not read a ${key === 'GAS_WALLET_PRIVATE_KEY' ? 'gas wallet' : 'audit signer'} balance: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
}
