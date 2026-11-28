import { z } from 'zod';
import { providerOrderSchema } from '../../../wallet/dto/wallet-response.dto.js';

// A new on-ramp or off-ramp order and the Transak widget link to open in a popup. The link is single-use
// and expires after 5 minutes; start a new order rather than reuse it.
export const rampSessionResponseSchema = z.strictObject({
  order: providerOrderSchema,
  widgetUrl: z.url().meta({ example: 'https://global-stg.transak.com/?apiKey=...&sessionId=...' }),
  widgetUrlExpiresAt: z.iso.datetime(),
});

export type RampSessionResponseDto = z.output<typeof rampSessionResponseSchema>;
