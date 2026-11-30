import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { Public } from '../../../auth/decorators/public.decorator.js';
import {
  type ListPublicAppealsQueryDto,
  listPublicAppealsQuerySchema,
  type ListPublicAppealsResponseDto,
  listPublicAppealsResponseSchema,
  type PublicAppealDto,
  publicAppealSchema,
} from '../../dto/public-appeal.dto.js';
import { PublicAppealService } from '../public-appeal.service.js';

// Signed out: appeals, the funds-only requests outside any event, with their funding progress.
@Controller('public/appeals')
@Public()
export class PublicAppealController {
  constructor(private readonly publicAppealService: PublicAppealService) {}

  @Get()
  @ApiOkResponse({ standardSchema: listPublicAppealsResponseSchema })
  listAppeals(@Query({ schema: listPublicAppealsQuerySchema }) query: ListPublicAppealsQueryDto): Promise<ListPublicAppealsResponseDto> {
    return this.publicAppealService.listAppeals(query);
  }

  @Get(':appealId')
  @ApiOkResponse({ standardSchema: publicAppealSchema })
  @ApiNotFoundResponse({ description: 'No such appeal' })
  getAppeal(@Param('appealId', { schema: z.uuid() }) appealId: string): Promise<PublicAppealDto> {
    return this.publicAppealService.getAppeal(appealId);
  }
}
