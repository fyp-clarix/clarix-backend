import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AccountRepository } from "./account.repository.js";
import {
  createAccountSchema,
  listAccountsSchema,
  type CreateAccountInput,
  type ListAccountsInput,
} from "./account.types.js";

@Injectable()
export class AccountService {
  constructor(
    private readonly repository: AccountRepository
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

  listAccounts(input: ListAccountsInput = {}) {
    const { status, search, limit, offset } = listAccountsSchema.parse(input);

    return this.repository.findMany(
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

  suspendIfActive(id: string): Promise<boolean> {
    return this.repository.suspendIfActive(z.uuid().parse(id));
  }

  reactivateIfSuspended(id: string): Promise<boolean> {
    return this.repository.reactivateIfSuspended(z.uuid().parse(id));
  }

  countByStatus() {
    return this.repository.countByStatus();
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
}
