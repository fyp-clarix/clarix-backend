import { Body, Controller, Delete, Get, Header, HttpCode, Post, Put, Res, UploadedFile } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import {
  bootstrapAdminSchema,
  type BootstrapAdminDto,
} from '../dto/bootstrap-admin/bootstrap-admin.dto.js';
import { AuthService } from '../auth.service.js';
import { registerSchema, type RegisterDto } from '../dto/register/register.dto.js';
import {
  registerResponseSchema,
  type RegisterResponseDto,
} from '../dto/register/register-response.dto.js';
import { meResponseSchema, type MeResponseDto } from '../dto/me-response.dto.js';
import { CurrentSession } from '../decorators/current-session.decorator.js';
import { Public } from '../decorators/public.decorator.js';
import type { AuthenticatedSession } from '../session/session.types.js';
import { type LoginDto, loginSchema } from '../dto/login/login.dto.js';
import { loginResponseSchema, type LoginResponseDto } from '../dto/login/login-response.dto.js';
import { clearSessionCookie, setSessionCookie } from '../session/session.cookie.js';
import type { Response } from 'express';
import { type ImageUrlResponseDto, imageUrlResponseSchema } from '../../storage/dto/image-url-response.dto.js';
import { ImageUpload, type UploadedImage, uploadedBytes } from '../../storage/decorators/image-upload.decorator.js';
import { MediaService } from '../../storage/media/media.service.js';

import { csrfResponseSchema, type CsrfResponseDto } from '../dto/csrf-response.dto.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly mediaService: MediaService,
  ) {}

  @Post('register')
  @Public()
  @ApiCreatedResponse({ standardSchema: registerResponseSchema })
  @ApiConflictResponse({ description: 'Email is already registered' })
  register(
    @Body({ schema: registerSchema }) dto: RegisterDto,
  ): Promise<RegisterResponseDto> {
    return this.authService.register(dto);
  }

  @Post('bootstrap-admin')
  @Public()
  @ApiCreatedResponse({ standardSchema: registerResponseSchema })
  @ApiForbiddenResponse({ description: 'Invalid bootstrap token' })
  @ApiConflictResponse({ description: 'An administrator already exists, or the email is registered' })
  @ApiNotFoundResponse({ description: 'Bootstrap is disabled (no ADMIN_BOOTSTRAP_TOKEN)' })
  bootstrapAdmin(
    @Body({ schema: bootstrapAdminSchema }) dto: BootstrapAdminDto,
  ): Promise<RegisterResponseDto> {
    return this.authService.bootstrapAdmin(dto);
  }

  @Post('login')
  @Public()
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: loginResponseSchema })
  @ApiUnauthorizedResponse({ description: 'Invalid email or password' })
  @Header('Cache-Control', 'no-store')
  async login(
    @Body({ schema: loginSchema }) dto: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<LoginResponseDto> {
    const { token, csrfToken, accountId } = await this.authService.login(dto);
    
    setSessionCookie(res, token);

    return {
      ...(await this.authService.getCurrentAccount(accountId)),
      csrfToken,
    };
  }

  @Post('logout')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Session revoked and cookie cleared' })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  async logout(
    @CurrentSession() auth: AuthenticatedSession,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logout(auth.sessionId);

    clearSessionCookie(res);
  }

  @Get('csrf')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: csrfResponseSchema })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  csrf(@CurrentSession() auth: AuthenticatedSession): CsrfResponseDto {
    return { csrfToken: auth.csrfToken };
  }

  @Get('me')
  @ApiOkResponse({ standardSchema: meResponseSchema })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  @Header('Cache-Control', 'no-store')
  me(@CurrentSession() auth: AuthenticatedSession): Promise<MeResponseDto> {
    return this.authService.getCurrentAccount(auth.accountId);
  }

  // Optional, and only ever shown to signed-in viewers: never on the public pages.
  @Put('me/avatar')
  @ImageUpload()
  @ApiOkResponse({ standardSchema: imageUrlResponseSchema })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  uploadAvatar(@CurrentSession() auth: AuthenticatedSession, @UploadedFile() file: UploadedImage): Promise<ImageUrlResponseDto> {
    return this.mediaService.replace('avatar', auth.accountId, uploadedBytes(file), 'Account not found');
  }

  @Delete('me/avatar')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Profile picture removed; the placeholder shows' })
  @ApiUnauthorizedResponse({ description: 'No valid session' })
  async removeAvatar(@CurrentSession() auth: AuthenticatedSession): Promise<void> {
    await this.mediaService.remove('avatar', auth.accountId, 'Account not found');
  }
}
