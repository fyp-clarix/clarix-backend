import {
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { z } from 'zod';
import { CurrentSession } from '../../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../../auth/session/session.types.js';
import {
  type ListMyVolunteerAssignmentsQueryDto,
  listMyVolunteerAssignmentsQuerySchema,
  type ListMyVolunteerAssignmentsResponseDto,
  listMyVolunteerAssignmentsResponseSchema,
  type MyVolunteerAssignmentDto,
  myVolunteerAssignmentSchema,
} from '../dto/my-volunteer-assignments.dto.js';
import { VolunteerAssignmentService } from '../volunteer-assignment.service.js';

// The signed-in volunteer's own offers. An offer belongs to one person, not to an organization role,
// so these routes use the session; someone else's offer is 404.
@Controller('volunteer-assignments')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class VolunteerAssignmentController {
  constructor(private readonly volunteerService: VolunteerAssignmentService) {}

  // Declared before the :offerId routes.
  @Get('mine')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: listMyVolunteerAssignmentsResponseSchema })
  listMine(
    @CurrentSession() auth: AuthenticatedSession,
    @Query({ schema: listMyVolunteerAssignmentsQuerySchema })
    query: ListMyVolunteerAssignmentsQueryDto,
  ): Promise<ListMyVolunteerAssignmentsResponseDto> {
    return this.volunteerService.listMine(auth, query);
  }

  @Post(':offerId/accept')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: myVolunteerAssignmentSchema })
  @ApiForbiddenResponse({ description: 'Bad Origin/CSRF token' })
  @ApiNotFoundResponse({
    description:
      'Offer not found, not yours, or your membership is no longer active',
  })
  @ApiConflictResponse({
    description:
      'Already answered, the mission is no longer open, or it already has all the volunteers it needs',
  })
  accept(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('offerId', { schema: z.uuid() }) offerId: string,
  ): Promise<MyVolunteerAssignmentDto> {
    return this.volunteerService.accept(auth, offerId);
  }

  @Post(':offerId/decline')
  @HttpCode(200)
  @ApiOkResponse({ standardSchema: myVolunteerAssignmentSchema })
  @ApiForbiddenResponse({ description: 'Bad Origin/CSRF token' })
  @ApiNotFoundResponse({
    description:
      'Offer not found, not yours, or your membership is no longer active',
  })
  @ApiConflictResponse({
    description: 'Already answered, or the mission is no longer open',
  })
  decline(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('offerId', { schema: z.uuid() }) offerId: string,
  ): Promise<MyVolunteerAssignmentDto> {
    return this.volunteerService.decline(auth, offerId);
  }
}
