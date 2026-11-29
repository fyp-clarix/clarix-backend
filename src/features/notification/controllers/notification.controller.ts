import { Controller, Get, Header, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiForbiddenResponse, ApiNoContentResponse, ApiNotFoundResponse, ApiOkResponse, ApiUnauthorizedResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import {
  type ListNotificationsQueryDto,
  listNotificationsQuerySchema,
  type ListNotificationsResponseDto,
  listNotificationsResponseSchema,
  type UnreadCountDto,
  unreadCountSchema,
} from '../dto/notification.dto.js';
import { NotificationService } from '../notification.service.js';

// The signed-in account's own notifications, system admin included.
@Controller('notifications')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class NotificationController {
  constructor(private readonly notificationService: NotificationService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listNotificationsResponseSchema, description: 'Newest first' })
  list(
    @CurrentSession() auth: AuthenticatedSession,
    @Query({ schema: listNotificationsQuerySchema }) query: ListNotificationsQueryDto,
  ): Promise<ListNotificationsResponseDto> {
    return this.notificationService.list(auth.accountId, query);
  }

  @Get('unread-count')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: unreadCountSchema })
  unreadCount(@CurrentSession() auth: AuthenticatedSession): Promise<UnreadCountDto> {
    return this.notificationService.unreadCount(auth.accountId);
  }

  @Post('read-all')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Every unread notification marked read' })
  @ApiForbiddenResponse({ description: 'A bad Origin/CSRF token' })
  markAllRead(@CurrentSession() auth: AuthenticatedSession): Promise<void> {
    return this.notificationService.markAllRead(auth.accountId);
  }

  @Post(':notificationId/read')
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Marked read (already read stays as it was)' })
  @ApiForbiddenResponse({ description: 'A bad Origin/CSRF token' })
  @ApiNotFoundResponse({ description: 'Not one of the caller’s notifications' })
  markRead(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('notificationId', { schema: z.uuid() }) notificationId: string,
  ): Promise<void> {
    return this.notificationService.markRead(auth.accountId, notificationId);
  }
}
