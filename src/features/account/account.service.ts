import { Injectable } from "@nestjs/common";
import { AccountRepository } from "./account.repository.js";
import { createAccountSchema, type CreateAccountInput } from "./account.types.js";

@Injectable()
export class AccountService {
  constructor(
    private readonly repository: AccountRepository
  ) {}

  getCurrent(id: string) {
    return this.repository.findById(id);
  }

  isEmailTaken(email: string): Promise<boolean> {
    return this.repository.existsByEmail(email);
  }

  createAccount(input: CreateAccountInput) {
    const { email, passwordHash, displayName, phone } = createAccountSchema.parse(input);

    return this.repository.create({ email, passwordHash, displayName, phone });
  }
}
