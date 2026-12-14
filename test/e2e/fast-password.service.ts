import { Injectable } from '@nestjs/common';
import * as argon2 from 'argon2';
import { PasswordService } from '../../src/features/auth/services/password.service.js';

// Same argon2id code path, at the smallest cost argon2 allows: the suite registers hundreds of accounts.
@Injectable()
export class FastPasswordService extends PasswordService {
  protected override readonly options: argon2.HashOptions = {
    type: argon2.argon2id,
    memoryCost: 1024,
    timeCost: 1,
    parallelism: 1,
  };
}
