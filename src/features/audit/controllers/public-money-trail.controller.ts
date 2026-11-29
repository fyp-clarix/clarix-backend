import { Controller, Get, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { Public } from '../../auth/decorators/public.decorator.js';
import {
  type ListMoneyTrailQueryDto,
  listMoneyTrailQuerySchema,
  type ListMoneyTrailResponseDto,
  listMoneyTrailResponseSchema,
} from '../dto/money-trail.dto.js';
import { MoneyTrailService } from '../money-trail/money-trail.service.js';

// Signed out: where donated TRNSK went, each step with its Sepolia transaction.
@Controller('public/money-trail')
@Public()
export class PublicMoneyTrailController {
  constructor(private readonly moneyTrailService: MoneyTrailService) {}

  @Get()
  @ApiOkResponse({ standardSchema: listMoneyTrailResponseSchema, description: 'Confirmed donations and recipients’ cash-outs, newest first' })
  list(@Query({ schema: listMoneyTrailQuerySchema }) query: ListMoneyTrailQueryDto): Promise<ListMoneyTrailResponseDto> {
    return this.moneyTrailService.list(query);
  }
}
