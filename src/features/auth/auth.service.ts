import { ConflictException, Injectable } from '@nestjs/common';
import { AccountService } from '../account/account.service.js';
import { RegisterDto } from './dto/register.dto.js';

@Injectable()
export class AuthService {
  constructor(
    private readonly accountService: AccountService
  ) {}

  async register(dto: RegisterDto) {
    if (await this.accountService.isEmailTaken(dto.email)) {
      throw new ConflictException('Email is already registered');
    }

  }
}
