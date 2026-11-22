import { z } from 'zod';
import { EventStatus } from '../../../../generated/prisma/enums.js';
import { participationResponseSchema } from '../participation-response.dto.js';

// The organization's own invitations and participations, each with the event it belongs to.
export const organizationParticipationSchema = participationResponseSchema.extend({
  event: z.strictObject({ id: z.uuid(), title: z.string(), status: z.enum(EventStatus), coverUrl: z.string().nullable() }),
});

export const listParticipationsResponseSchema = z.strictObject({
  items: z.array(organizationParticipationSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type OrganizationParticipationDto = z.output<typeof organizationParticipationSchema>;
export type ListParticipationsResponseDto = z.output<typeof listParticipationsResponseSchema>;
