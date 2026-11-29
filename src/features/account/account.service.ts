import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { Transactional } from "@nestjs-cls/transactional";
import { z } from "zod";
import { AccountRepository } from "./account.repository.js";
import {
  createAccountSchema,
  listAccountsSchema,
  type CreateAccountInput,
  type ListAccountsInput,
} from "./account.types.js";
import { DomainEventService } from "../domain-event/domain-event.service.js";
import { recipients } from "../notification/recipients.js";
import { SessionService } from "../auth/session/session.service.js";
import type { AccountCountsResponseDto } from "./dto/account-counts/account-counts-response.dto.js";
import type { ListAccountsResponseDto } from "./dto/list-accounts/list-accounts-response.dto.js";
import { StorageService } from "../storage/storage.service.js";

@Injectable()
export class AccountService {
  constructor(
    private readonly repository: AccountRepository,
    private readonly sessionService: SessionService,
    private readonly domainEvents: DomainEventService,
    private readonly storage: StorageService,
  ) {}

  findCredentialsByEmail(email: string) {
    return this.repository.findCredentialsByEmail(email);
  }

  getCurrent(id: string) {
    return this.repository.findById(id);
  }

  findById(id: string) {
    return this.repository.findById(z.uuid().parse(id));
  }

  // Administrator listing.
  async listAccounts(input: ListAccountsInput = {}): Promise<ListAccountsResponseDto> {
    const { status, search, limit, offset } = listAccountsSchema.parse(input);

    const { items, total } = await this.repository.findMany(
      {
        status,
        ...(search && {
          OR: [
            { email: { contains: search, mode: "insensitive" } },
            { displayName: { contains: search, mode: "insensitive" } },
          ],
        }),
      },
      { limit, offset },
    );

    return {
      items: items.map(({ avatarKey, ...account }) => ({ ...account, avatarUrl: this.storage.mediaUrl(avatarKey), createdAt: account.createdAt.toISOString() })),
      total,
      limit,
      offset,
    };
  }

  async countAccounts(): Promise<AccountCountsResponseDto> {
    const byStatus = await this.repository.countByStatus();
    const total = Object.values(byStatus).reduce((sum, n) => sum + n, 0);

    return { total, active: byStatus.ACTIVE, suspended: byStatus.SUSPENDED, closed: byStatus.CLOSED };
  }

  isEmailTaken(email: string): Promise<boolean> {
    return this.repository.existsByEmail(email);
  }

  hasSystemAdmin(): Promise<boolean> {
    return this.repository.existsByRole('SYSTEM_ADMIN');
  }

  lockAdminBootstrap(): Promise<void> {
    return this.repository.lockAdminBootstrap();
  }

  // Public registration: platformRole comes from the column default (MEMBER).
  createAccount(input: CreateAccountInput) {
    const { email, passwordHash, displayName, phone } = createAccountSchema.parse(input);

    return this.repository.create({ email, passwordHash, displayName, phone });
  }

  // Only for the one-time bootstrap; the caller must hold lockAdminBootstrap() and have checked hasSystemAdmin().
  createBootstrapAdmin(input: CreateAccountInput) {
    const { email, passwordHash, displayName, phone } = createAccountSchema.parse(input);

    return this.repository.create({ email, passwordHash, displayName, phone, platformRole: 'SYSTEM_ADMIN' });
  }

  // ACTIVE → SUSPENDED, revoking every session; status, revocation and log commit together.
  @Transactional()
  async suspendAccount(actorId: string, accountId: string): Promise<void> {
    // Suspending yourself could lock out the only administrator.
    if (actorId === accountId) {
      throw new ForbiddenException('You cannot suspend your own account');
    }

    const account = await this.findById(accountId);
    if (!account) throw new NotFoundException('Account not found');

    if (!(await this.repository.suspendIfActive(accountId))) {
      throw new ConflictException('Only an ACTIVE account can be suspended');
    }

    await this.sessionService.revokeAll(accountId);

    await this.domainEvents.emit({
      log: {
        action: 'ACCOUNT_SUSPENDED',
        actorId,
        subjectType: 'Account',
        subjectId: accountId,
        safeBefore: { status: 'ACTIVE' },
        safeAfter: { status: 'SUSPENDED' },
      },
    });
  }

  // SUSPENDED → ACTIVE. Revoked sessions stay revoked: the account signs in again.
  @Transactional()
  async reactivateAccount(actorId: string, accountId: string): Promise<void> {
    // Unreachable through the API (a suspended account has no session); kept so the rule holds for any caller.
    if (actorId === accountId) {
      throw new ForbiddenException('You cannot reactivate your own account');
    }

    const account = await this.findById(accountId);
    if (!account) throw new NotFoundException('Account not found');

    if (!(await this.repository.reactivateIfSuspended(accountId))) {
      throw new ConflictException('Only a SUSPENDED account can be reactivated');
    }

    await this.domainEvents.emit({
      log: {
        action: 'ACCOUNT_REACTIVATED',
        actorId,
        subjectType: 'Account',
        subjectId: accountId,
        safeBefore: { status: 'SUSPENDED' },
        safeAfter: { status: 'ACTIVE' },
      },
      notify: [{ type: 'ACCOUNT_REACTIVATED', to: [recipients.account(accountId)], subjectType: 'Account', subjectId: accountId, params: {} }],
    });
  }

  findIdAndStatusByEmail(email: string) {
    return this.repository.findIdAndStatusByEmail(email);
  }
}
