import { Injectable, type OnModuleInit } from "@nestjs/common";
import * as argon2 from "argon2";
import { randomBytes } from "node:crypto";

// These options balance security and performance (OWASP recommended profiles)
const HASH_OPTIONS: argon2.HashOptions = {
  type: argon2.argon2id, // Recommended variant against side-channel and GPU attacks
  memoryCost: 65536,     // 64 MiB of memory usage
  timeCost: 3,           // 3 iterations
  parallelism: 4,        // 4 concurrent threads
};

@Injectable()
export class PasswordService implements OnModuleInit {
  // Tests swap in a lighter cost (test/e2e/helpers.ts); production always uses HASH_OPTIONS.
  protected readonly options: argon2.HashOptions = HASH_OPTIONS;

  // Same options as real hashes, so verifying against it costs the same time.
  private dummyHash!: string;

  async onModuleInit() {
    this.dummyHash = await argon2.hash(randomBytes(32), this.options);
  }

  hash(password: string): Promise<string> {
    return argon2.hash(password, this.options);
  }

  // With no stored hash (unknown email), still spend a full verify so timing does not reveal which emails exist.
  async verify(hash: string | null | undefined, password: string): Promise<boolean> {
    if (!hash) {
      await argon2.verify(this.dummyHash, password);
      return false;
    }

    return argon2.verify(hash, password);
  }
}
