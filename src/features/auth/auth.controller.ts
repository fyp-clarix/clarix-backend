import { Body, Controller, Post } from '@nestjs/common';
import { ApiConflictResponse, ApiCreatedResponse } from '@nestjs/swagger';
import { AuthService } from './auth.service.js';
import { registerSchema, type RegisterDto } from './dto/register.dto.js';
import {
  registerResponseSchema,
  type RegisterResponseDto,
} from './dto/register-response.dto.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @ApiCreatedResponse({ standardSchema: registerResponseSchema })
  @ApiConflictResponse({ description: 'Email is already registered' })
  register(
    @Body({ schema: registerSchema }) dto: RegisterDto,
  ): Promise<RegisterResponseDto> {
    return this.authService.register(dto);
  }
}
