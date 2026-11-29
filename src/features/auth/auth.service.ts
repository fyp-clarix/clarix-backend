import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Env } from '../../config/index.js';
import { Prisma, type Account } from '../../generated/prisma/client.js';
import type { PlatformRole } from '../../generated/prisma/enums.js';
import type { BootstrapAdminDto } from './dto/bootstrap-admin/bootstrap-admin.dto.js';
import { AccountService } from '../account/account.service.js';
import type { CreateAccountInput } from '../account/account.types.js';
import { DomainEventService } from '../domain-event/domain-event.service.js';
import type { RegisterDto } from './dto/register/register.dto.js';
import type { RegisterResponseDto } from './dto/register/register-response.dto.js';
import type { MeResponseDto } from './dto/me-response.dto.js';
import { StorageService } from '../storage/storage.service.js';
import { PasswordService } from './services/password.service.js';
import { WalletService } from '../wallet/wallet.service.js';
import { Transactional } from '@nestjs-cls/transactional';
import type { GeneratedWallet } from '../wallet/wallet.types.js';
import type { LoginDto } from './dto/login/login.dto.js';
import { SessionService } from './session/session.service.js';
import { MembershipService } from '../organization/membership/membership.service.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly accountService: AccountService,
    private readonly passwordService: PasswordService,
    private readonly walletService: WalletService,
    private readonly domainEvents: DomainEventService,
    private readonly sessionService: SessionService,
    private readonly membershipService: MembershipService,
    private readonly storage: StorageService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async register({ email, password, displayName, phone }: RegisterDto) {
    // check is email taken
    if (await this.accountService.isEmailTaken(email)) {
      throw new ConflictException('Email is already registered');
    }

    // hash the password
    const passwordHash = await this.passwordService.hash(password);

    // generate an EOA for user
    const generatedWallet = this.walletService.generateWallet();

    return this.registerTx(
      { email, passwordHash, displayName, phone },
      generatedWallet,
      'MEMBER',
    );
  }

  // One-time creation of the first SYSTEM_ADMIN; refused once any SYSTEM_ADMIN exists.
  async bootstrapAdmin({ token, email, password, displayName, phone }: BootstrapAdminDto) {
    const expected = this.config.get('ADMIN_BOOTSTRAP_TOKEN', { infer: true });

    // Unset token means the feature is switched off on this deployment.
    if (!expected) throw new NotFoundException();
    if (!this.isBootstrapTokenValid(expected, token)) throw new ForbiddenException('Invalid bootstrap token');

    // Fast path only; registerTx re-checks under the advisory lock.
    if (await this.accountService.hasSystemAdmin()) {
      throw new ConflictException('An administrator already exists');
    }

    if (await this.accountService.isEmailTaken(email)) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await this.passwordService.hash(password);
    const generatedWallet = this.walletService.generateWallet();

    return this.registerTx(
      { email, passwordHash, displayName, phone },
      generatedWallet,
      'SYSTEM_ADMIN',
    );
  }

  async login({ email, password }: LoginDto) {
    const account = await this.accountService.findCredentialsByEmail(email);
    const passwordOk = await this.passwordService.verify(account?.passwordHash, password);

    if (!account || !passwordOk || account.status !== 'ACTIVE') {
      throw new UnauthorizedException("Invalid email or password");
    }

    const { token } = await this.sessionService.createAuthSession(account.id);

    return {
      token,
      csrfToken: this.sessionService.deriveCsrfToken(token),
      accountId: account.id
    };
  }

  async logout(sessionId: string): Promise<void> {
    await this.sessionService.revoke(sessionId);
  }

  async getCurrentAccount(accountId: string): Promise<MeResponseDto> {
    const [account, wallet, membership] = await Promise.all([
      this.accountService.getCurrent(accountId),
      this.walletService.findByAccountId(accountId),
      this.membershipService.findActiveByAccountId(accountId),
    ]);

    // A valid session implies both rows: sessions cascade with the account, and registration creates the wallet atomically.
    if (!account || !wallet) {
      throw new Error(`Authenticated account ${accountId} is missing its account or wallet row`);
    }

    return {
      id: account.id,
      email: account.email,
      displayName: account.displayName,
      avatarUrl: this.storage.mediaUrl(account.avatarKey),
      phone: account.phone,
      platformRole: account.platformRole,
      walletAddress: wallet.address,
      membership,
    };
  }

  // Account, wallet and log commit or roll back together.
  @Transactional()
  private async registerTx(
    input: CreateAccountInput,
    generatedWallet: GeneratedWallet,
    platformRole: PlatformRole,
  ): Promise<RegisterResponseDto> {
    if (platformRole === 'SYSTEM_ADMIN') {
      // Held until commit, so a concurrent bootstrap waits here and then sees this admin.
      await this.accountService.lockAdminBootstrap();
      if (await this.accountService.hasSystemAdmin()) {
        throw new ConflictException('An administrator already exists');
      }
    }

    try {
      const account = platformRole === 'SYSTEM_ADMIN'
        ? await this.accountService.createBootstrapAdmin(input)
        : await this.accountService.createAccount(input);
      const wallet = await this.walletService.createPersonalWallet(account.id, generatedWallet);

      await this.recordRegistration(account);

      return {
        id: account.id,
        email: account.email,
        displayName: account.displayName,
        walletAddress: wallet.address,
      }
    } catch (e) {
      // Lost the race with a concurrent registration; wallet P2002s are already mapped in WalletService.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Email is already registered');
      }

      throw e;
    }
  }

  // Hash both sides so timingSafeEqual gets equal lengths and the token length is not revealed.
  private isBootstrapTokenValid(expected: string, provided: string): boolean {
    const a = createHash('sha256').update(expected).digest();
    const b = createHash('sha256').update(provided).digest();

    return timingSafeEqual(a, b);
  }

  // Call after account and wallet creation, inside the registration transaction.
  private recordRegistration(
    account: Pick<Account, 'id' | 'platformRole'>,
    correlationId?: string,
  ) {
    return this.domainEvents.emit({
      log: {
        action: 'ACCOUNT_REGISTERED',
        actorId: account.id,
        subjectType: 'Account',
        subjectId: account.id,
        correlationId,
        safeAfter: { platformRole: account.platformRole, status: 'ACTIVE' },
      },
    });
  }
}
