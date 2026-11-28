import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { ExternalWebhook } from '../../../auth/decorators/external-webhook.decorator.js';
import { type TransakWebhookDto, transakWebhookSchema } from '../dto/transak-webhook.dto.js';
import { ProviderOrderService } from '../provider-order.service.js';

// Transak's order webhook. Called by Transak's servers, not the frontend, so it is left out of the API
// document. No session, Origin or CSRF: the body's JWT, signed with our access token, authenticates it.
@Controller('webhooks/transak')
@ApiExcludeController()
export class TransakWebhookController {
  constructor(private readonly providerOrderService: ProviderOrderService) {}

  // 200 for every verified delivery, known order or not: Transak never retries, and the sweep covers gaps.
  @Post()
  @ExternalWebhook()
  @HttpCode(200)
  async receive(@Body({ schema: transakWebhookSchema }) dto: TransakWebhookDto): Promise<void> {
    await this.providerOrderService.handleWebhook(dto);
  }
}
