import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Transactional } from '@nestjs-cls/transactional';
import { AccountService } from '../account/account.service.js';
import { ActivityLogService } from '../activity-log/activity-log.service.js';
import { SessionService } from '../auth/session/session.service.js';
import type { AccountCountsResponseDto } from './dto/account-counts/account-counts-response.dto.js';
import type { ListAccountsQueryDto } from './dto/list-accounts/list-accounts.dto.js';
import type { ListAccountsResponseDto } from './dto/list-accounts/list-accounts-response.dto.js';

@Injectable()
export class AdminService {
  constructor(
    private readonly accountService: AccountService,
    private readonly sessionService: SessionService,
    private readonly activityLogService: ActivityLogService,
  ) {}

  async listAccounts(query: ListAccountsQueryDto): Promise<ListAccountsResponseDto> {
    const { items, total } = await this.accountService.listAccounts(query);

    return {
      items: items.map((account) => ({ ...account, createdAt: account.createdAt.toISOString() })),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  async countAccounts(): Promise<AccountCountsResponseDto> {
    const byStatus = await this.accountService.countByStatus();
    const total = Object.values(byStatus).reduce((sum, n) => sum + n, 0);

    return { total, active: byStatus.ACTIVE, suspended: byStatus.SUSPENDED, closed: byStatus.CLOSED };
  }

  // ACTIVE → SUSPENDED, revoking every session; status, revocation and log commit together.
  @Transactional()
  async suspendAccount(actorId: string, accountId: string): Promise<void> {
    // Suspending yourself could lock out the only administrator.
    if (actorId === accountId) {
      throw new ForbiddenException('You cannot suspend your own account');
    }

    const account = await this.accountService.findById(accountId);
    if (!account) throw new NotFoundException('Account not found');

    if (!(await this.accountService.suspendIfActive(accountId))) {
      throw new ConflictException('Only an ACTIVE account can be suspended');
    }

    await this.sessionService.revokeAll(accountId);

    await this.activityLogService.record({
      action: 'ACCOUNT_SUSPENDED',
      actorId,
      subjectType: 'Account',
      subjectId: accountId,
      safeBefore: { status: 'ACTIVE' },
      safeAfter: { status: 'SUSPENDED' },
    });
  }

  // SUSPENDED → ACTIVE. Revoked sessions stay revoked: the account signs in again.
  @Transactional()
  async reactivateAccount(actorId: string, accountId: string): Promise<void> {
    // Unreachable through the API (a suspended account has no session); kept so the rule holds for any caller.
    if (actorId === accountId) {
      throw new ForbiddenException('You cannot reactivate your own account');
    }

    const account = await this.accountService.findById(accountId);
    if (!account) throw new NotFoundException('Account not found');

    if (!(await this.accountService.reactivateIfSuspended(accountId))) {
      throw new ConflictException('Only a SUSPENDED account can be reactivated');
    }

    await this.activityLogService.record({
      action: 'ACCOUNT_REACTIVATED',
      actorId,
      subjectType: 'Account',
      subjectId: accountId,
      safeBefore: { status: 'SUSPENDED' },
      safeAfter: { status: 'ACTIVE' },
    });
  }
}
