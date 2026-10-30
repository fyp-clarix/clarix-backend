import { Controller, HttpCode, Param, Post } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../auth/decorators/current-session.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { AdminService } from './admin.service.js';

@Controller('admin')
@Roles('SYSTEM_ADMIN')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not a SYSTEM_ADMIN, bad Origin/CSRF token, or self-suspension' })
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Post('accounts/:id/suspend')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Account suspended and all its sessions revoked' })
  @ApiNotFoundResponse({ description: 'Account not found' })
  @ApiConflictResponse({ description: 'Account is not ACTIVE' })
  async suspendAccount(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('id', { schema: z.uuid() }) id: string,
  ): Promise<void> {
    await this.adminService.suspendAccount(auth.accountId, id);
  }
}
