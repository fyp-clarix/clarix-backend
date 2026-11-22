import { z } from 'zod';
import { quantitySchema } from '../../../common/schemas.js';
import { eventResponseSchema } from './event-response.dto.js';
import { participationResponseSchema } from './participation-response.dto.js';

// Owner-labelled event stock: which inventory row it came from and how much is left to assign.
export const contributionResponseSchema = z.strictObject({
  id: z.uuid(),
  inventory: z.strictObject({
    id: z.uuid(),
    name: z.string(),
    unit: z.string(),
    // The item's picture; null shows the category icon.
    imageUrl: z.string().nullable(),
    category: z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() }),
    location: z.strictObject({ id: z.uuid(), name: z.string() }),
  }),
  contributedQuantity: quantitySchema,
  remainingQuantity: quantitySchema,
  createdAt: z.iso.datetime(),
});

// The event as the system admin and its invited or participating organizations see it.
export const eventDetailResponseSchema = z.strictObject({
  event: eventResponseSchema,
  // The account that accepted leadership; null until the lead invitation is accepted.
  lead: z
    .strictObject({
      organizationId: z.uuid(),
      organizationName: z.string(),
      accountId: z.uuid(),
      displayName: z.string(),
      avatarUrl: z.string().nullable(),
    })
    .nullable(),
  participations: z.array(
    participationResponseSchema.extend({ contributions: z.array(contributionResponseSchema) }),
  ),
});

export type ContributionResponseDto = z.output<typeof contributionResponseSchema>;
export type EventDetailResponseDto = z.output<typeof eventDetailResponseSchema>;
