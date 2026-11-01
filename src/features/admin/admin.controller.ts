import { Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../auth/decorators/current-session.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { AuthenticatedSession } from '../auth/session/session.types.js';
import { AdminService } from './admin.service.js';
import {
  accountCountsResponseSchema,
  type AccountCountsResponseDto,
} from './dto/account-counts/account-counts-response.dto.js';
import {
  listAccountsQuerySchema,
  type ListAccountsQueryDto,
} from './dto/list-accounts/list-accounts.dto.js';
import {
  listAccountsResponseSchema,
  type ListAccountsResponseDto,
} from './dto/list-accounts/list-accounts-response.dto.js';

@Controller('admin')
@Roles('SYSTEM_ADMIN')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiForbiddenResponse({ description: 'Not a SYSTEM_ADMIN, bad Origin/CSRF token, or acting on your own account' })
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('accounts')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listAccountsResponseSchema })
  listAccounts(
    @Query({ schema: listAccountsQuerySchema }) query: ListAccountsQueryDto,
  ): Promise<ListAccountsResponseDto> {
    return this.adminService.listAccounts(query);
  }

  @Get('accounts/counts')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: accountCountsResponseSchema })
  countAccounts(): Promise<AccountCountsResponseDto> {
    return this.adminService.countAccounts();
  }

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

  @Post('accounts/:id/reactivate')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Account reactivated; it must sign in again' })
  @ApiNotFoundResponse({ description: 'Account not found' })
  @ApiConflictResponse({ description: 'Account is not SUSPENDED' })
  async reactivateAccount(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('id', { schema: z.uuid() }) id: string,
  ): Promise<void> {
    await this.adminService.reactivateAccount(auth.accountId, id);
  }
}
