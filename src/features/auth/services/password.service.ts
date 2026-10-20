import { Injectable } from "@nestjs/common";
import * as argon2 from "argon2";

@Injectable()
export class PasswordService {
  constructor () {}

  async hash(password: string): Promise<string> {
    try {
      // These options balance security and performance (OWASP recommended profiles)
      const options: argon2.HashOptions = {
        type: argon2.argon2id, // Recommended variant against side-channel and GPU attacks
        memoryCost: 65536,     // 64 MiB of memory usage
        timeCost: 3,           // 3 iterations
        parallelism: 4,        // 4 concurrent threads
      };

      return await argon2.hash(password, options);
    } catch (error) {
      throw new Error(`Failed to hash password: ${(error as Error).message}`);
    }
  }

  verify(hash: string, password: string): Promise<boolean> {
    return argon2.verify(hash, password);
  }
}
