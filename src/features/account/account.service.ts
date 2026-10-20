import { Injectable } from "@nestjs/common";
import { AccountRepository } from "./account.repository.js";

@Injectable()
export class AccountService {
  constructor(
    private readonly repository: AccountRepository
  ) {}

  isEmailTaken(email: string): Promise<boolean> {
    return this.repository.existsByEmail(email);
  }
}
