import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { Public } from '../../auth/decorators/public.decorator.js';
import { AnchorService } from '../anchor/anchor.service.js';
import {
  type ActivityProofDto,
  activityProofSchema,
  type ListAnchorBatchesQueryDto,
  listAnchorBatchesQuerySchema,
  type ListAnchorBatchesResponseDto,
  listAnchorBatchesResponseSchema,
} from '../dto/anchor.dto.js';

// Signed out: the activity-log anchors on Sepolia, and the proof for a public entry.
@Controller('public/audit')
@Public()
export class PublicAuditController {
  constructor(private readonly anchorService: AnchorService) {}

  @Get('batches')
  @ApiOkResponse({ standardSchema: listAnchorBatchesResponseSchema, description: 'Anchored batches, newest first' })
  listBatches(@Query({ schema: listAnchorBatchesQuerySchema }) query: ListAnchorBatchesQueryDto): Promise<ListAnchorBatchesResponseDto> {
    return this.anchorService.listBatches(query);
  }

  @Get('activities/:activityId')
  @ApiOkResponse({ standardSchema: activityProofSchema, description: 'anchor is null until its batch is confirmed on-chain' })
  @ApiNotFoundResponse({ description: 'No such entry, or not a kind that is published' })
  proof(@Param('activityId', { schema: z.uuid() }) activityId: string): Promise<ActivityProofDto> {
    return this.anchorService.proof(activityId);
  }
}
