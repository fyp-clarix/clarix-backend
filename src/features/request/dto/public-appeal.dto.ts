import { z } from 'zod';
import { AidRequestStatus } from '../../../generated/prisma/enums.js';
import { publicRequestSchema } from './public-event.dto.js';

// Appeals (2026-12-01): funds-only requests outside any event, public like an event's requests.
// Amounts are in the funds unit (TRNSK, shown as USDC), so an appeal's items can be added together.

export const APPEAL_SORTS = ['NEWEST', 'MOST_NEEDED', 'NEARLY_FUNDED'] as const;

export const publicAppealSchema = publicRequestSchema.extend({
  funding: z.strictObject({
    raised: z.string().meta({ description: 'Confirmed donations across the appeal, a decimal string' }),
    target: z.string().meta({ description: 'Sum of the appeal items’ targets, a decimal string' }),
  }),
});

export const listPublicAppealsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(12),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(AidRequestStatus).optional(),
  sort: z.enum(APPEAL_SORTS).default('NEWEST'),
  // Matches the appeal title or the requesting organization's name.
  q: z.string().trim().max(100).optional(),
});

export const listPublicAppealsResponseSchema = z.strictObject({
  items: z.array(publicAppealSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  // How many appeals each status tab would show for the same search.
  statusCounts: z.strictObject({ OPEN: z.number().int(), TARGET_MET: z.number().int() }),
  // Confirmed donations to every appeal, a decimal string.
  raised: z.string(),
});

export type PublicAppealDto = z.output<typeof publicAppealSchema>;
export type ListPublicAppealsQueryDto = z.output<typeof listPublicAppealsQuerySchema>;
export type ListPublicAppealsResponseDto = z.output<typeof listPublicAppealsResponseSchema>;
