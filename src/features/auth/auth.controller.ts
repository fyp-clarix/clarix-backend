import { Body, Controller, Get, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AuthService } from './auth.service.js';
import { registerSchema, type RegisterDto } from './dto/register/register.dto.js';
import {
  registerResponseSchema,
  type RegisterResponseDto,
} from './dto/register/register-response.dto.js';
import { meResponseSchema, type MeResponseDto } from './dto/me-response.dto.js';
import { CurrentSession } from './decorators/current-session.decorator.js';
import { Public } from './decorators/public.decorator.js';
import type { AuthenticatedSession } from './session/session.types.js';

@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('register')
  @Public()
  @ApiCreatedResponse({ standardSchema: registerResponseSchema })
  @ApiConflictResponse({ description: 'Email is already registered' })
  register(
    @Body({ schema: registerSchema }) dto: RegisterDto,
  ): Promise<RegisterResponseDto> {
    return this.authService.register(dto);
  }

  @Get('me')
  @ApiOkResponse({ standardSchema: meResponseSchema })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  me(@CurrentSession() auth: AuthenticatedSession): Promise<MeResponseDto> {
    return this.authService.getCurrentAccount(auth.accountId);
  }
}
