import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse } from '@nestjs/swagger';
import { z } from 'zod';
import { Public } from '../../auth/decorators/public.decorator.js';
import {
  type EventTransparencyReportDto,
  eventTransparencyReportSchema,
  type OrganizationProfileDto,
  organizationProfileSchema,
  type PublicLedgerDto,
  type PublicLedgerQueryDto,
  publicLedgerQuerySchema,
  publicLedgerSchema,
} from '../dto/report.dto.js';
import { ReportService } from '../report.service.js';

// T1–T3, signed out. Recalculated at most once a minute.
@Controller('public')
@Public()
export class PublicReportController {
  constructor(private readonly reportService: ReportService) {}

  @Get('events/:eventId/report')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOkResponse({ standardSchema: eventTransparencyReportSchema })
  @ApiNotFoundResponse({
    description: 'No such event, or not public yet (it has no lead)',
  })
  eventReport(
    @Param('eventId', { schema: z.uuid() }) eventId: string,
  ): Promise<EventTransparencyReportDto> {
    return this.reportService.eventTransparency(eventId);
  }

  @Get('organizations/:orgId/profile')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOkResponse({ standardSchema: organizationProfileSchema })
  @ApiNotFoundResponse({ description: 'No such verified organization' })
  organizationProfile(
    @Param('orgId', { schema: z.uuid() }) orgId: string,
  ): Promise<OrganizationProfileDto> {
    return this.reportService.organizationProfile(orgId);
  }

  @Get('ledger')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOkResponse({
    standardSchema: publicLedgerSchema,
    description:
      'Public records newest first, with the whole log’s counts per action',
  })
  ledger(
    @Query({ schema: publicLedgerQuerySchema }) query: PublicLedgerQueryDto,
  ): Promise<PublicLedgerDto> {
    return this.reportService.ledger(query);
  }
}
