import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma, type Account } from '../../generated/prisma/client.js';
import { AccountService } from '../account/account.service.js';
import type { CreateAccountInput } from '../account/account.types.js';
import { ActivityLogService } from '../activity-log/activity-log.service.js';
import type { RegisterDto } from './dto/register/register.dto.js';
import type { RegisterResponseDto } from './dto/register/register-response.dto.js';
import type { MeResponseDto } from './dto/me-response.dto.js';
import { PasswordService } from './services/password.service.js';
import { WalletService } from '../wallet/wallet.service.js';
import { Transactional } from '@nestjs-cls/transactional';
import type { GeneratedWallet } from '../wallet/wallet.types.js';
import type { LoginDto } from './dto/login/login.dto.js';
import { SessionService } from './session/session.service.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly accountService: AccountService,
    private readonly passwordService: PasswordService,
    private readonly walletService: WalletService,
    private readonly activityLogService: ActivityLogService,
    private readonly sessionService: SessionService,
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
    const [account, wallet] = await Promise.all([
      this.accountService.getCurrent(accountId),
      this.walletService.findByAccountId(accountId),
    ]);

    // A valid session implies both rows: sessions cascade with the account, and registration creates the wallet atomically.
    if (!account || !wallet) {
      throw new Error(`Authenticated account ${accountId} is missing its account or wallet row`);
    }

    return {
      id: account.id,
      email: account.email,
      displayName: account.displayName,
      phone: account.phone,
      platformRole: account.platformRole,
      walletAddress: wallet.address,
    };
  }

  // Account, wallet and log commit or roll back together.
  @Transactional()
  private async registerTx(
    input: CreateAccountInput,
    generatedWallet: GeneratedWallet,
  ): Promise<RegisterResponseDto> {
    try {
      const account = await this.accountService.createAccount(input);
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

  // Call after account and wallet creation, inside the registration transaction.
  private recordRegistration(
    account: Pick<Account, 'id' | 'platformRole'>,
    correlationId?: string,
  ) {
    return this.activityLogService.record({
      action: 'ACCOUNT_REGISTERED',
      actorId: account.id,
      subjectType: 'Account',
      subjectId: account.id,
      correlationId,
      safeAfter: { platformRole: account.platformRole, status: 'ACTIVE' },
    });
  }
}
