import { Body, Controller, Get, Header, Param, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { type ListRequestsQueryDto, listRequestsQuerySchema } from '../dto/list-requests.dto.js';
import { type RequestItemInputDto, requestItemInputSchema } from '../dto/request-item-input.dto.js';
import {
  type ListRequestsResponseDto,
  listRequestsResponseSchema,
  type RequestItemResponseDto,
  requestItemResponseSchema,
  type RequestResponseDto,
  requestResponseSchema,
} from '../dto/request-response.dto.js';
import { type UpdateItemDto, updateItemSchema } from '../dto/update-item.dto.js';
import { type UpdateRequestDto, updateRequestSchema } from '../dto/update-request.dto.js';
import { RequestService } from '../request.service.js';

const EDIT_REFUSALS = {
  notFound: 'No such request (or item), or you are not its requester',
  forbidden: "Your organization role can't edit it, your organization no longer takes part, or a bad Origin/CSRF token",
  conflict: 'The event is not active, the target is met, or the change breaks the edit rules after a contribution',
} as const;

// A request, managed by its requester: the submitting member, or the requesting organization's
// ORG_ADMIN, LEAD_COORDINATOR and COORDINATOR. Access depends on the request, so the service checks it.
@Controller('requests')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class RequestController {
  constructor(private readonly requestService: RequestService) {}

  // Declared before :requestId, or Nest would read "mine" as an id.
  @Get('mine')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listRequestsResponseSchema })
  listMine(@CurrentSession() auth: AuthenticatedSession, @Query({ schema: listRequestsQuerySchema }) query: ListRequestsQueryDto): Promise<ListRequestsResponseDto> {
    return this.requestService.listMine(auth.accountId, query);
  }

  @Get(':requestId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: requestResponseSchema })
  @ApiNotFoundResponse({ description: 'No such request, or not visible to you (see the public event view instead)' })
  getRequest(@CurrentSession() auth: AuthenticatedSession, @Param('requestId', { schema: z.uuid() }) requestId: string): Promise<RequestResponseDto> {
    return this.requestService.getRequest(auth, requestId);
  }

  @Patch(':requestId')
  @ApiOkResponse({ standardSchema: requestResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body or unknown location' })
  @ApiForbiddenResponse({ description: EDIT_REFUSALS.forbidden })
  @ApiNotFoundResponse({ description: EDIT_REFUSALS.notFound })
  @ApiConflictResponse({ description: EDIT_REFUSALS.conflict })
  updateRequest(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('requestId', { schema: z.uuid() }) requestId: string,
    @Body({ schema: updateRequestSchema }) dto: UpdateRequestDto,
  ): Promise<RequestResponseDto> {
    return this.requestService.updateRequest(auth, requestId, dto);
  }

  @Post(':requestId/items')
  @ApiCreatedResponse({ standardSchema: requestItemResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body, unknown or inactive category, or a unit the category does not allow' })
  @ApiForbiddenResponse({ description: EDIT_REFUSALS.forbidden })
  @ApiNotFoundResponse({ description: EDIT_REFUSALS.notFound })
  @ApiConflictResponse({ description: `${EDIT_REFUSALS.conflict}; or a funds item for an organization without a wallet` })
  addItem(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('requestId', { schema: z.uuid() }) requestId: string,
    @Body({ schema: requestItemInputSchema }) dto: RequestItemInputDto,
  ): Promise<RequestItemResponseDto> {
    return this.requestService.addItem(auth, requestId, dto);
  }

  @Patch(':requestId/items/:itemId')
  @ApiOkResponse({ standardSchema: requestItemResponseSchema })
  @ApiBadRequestResponse({ description: 'Invalid body, unknown or inactive category, or a unit the category does not allow' })
  @ApiForbiddenResponse({ description: EDIT_REFUSALS.forbidden })
  @ApiNotFoundResponse({ description: EDIT_REFUSALS.notFound })
  @ApiConflictResponse({ description: EDIT_REFUSALS.conflict })
  updateItem(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('requestId', { schema: z.uuid() }) requestId: string,
    @Param('itemId', { schema: z.uuid() }) itemId: string,
    @Body({ schema: updateItemSchema }) dto: UpdateItemDto,
  ): Promise<RequestItemResponseDto> {
    return this.requestService.updateItem(auth, requestId, itemId, dto);
  }
}
