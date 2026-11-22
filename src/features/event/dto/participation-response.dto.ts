import { z } from 'zod';
import { OrganizationType, ParticipationRole, ParticipationStatus } from '../../../generated/prisma/enums.js';

// One organization's place in one event: an invitation until accepted or declined.
export const participationResponseSchema = z.strictObject({
  id: z.uuid(),
  eventId: z.uuid(),
  organization: z.strictObject({ id: z.uuid(), name: z.string(), type: z.enum(OrganizationType), logoUrl: z.string().nullable() }),
  role: z.enum(ParticipationRole),
  status: z.enum(ParticipationStatus),
  invitedAt: z.iso.datetime(),
  acceptedAt: z.iso.datetime().nullable(),
});

export type ParticipationResponseDto = z.output<typeof participationResponseSchema>;
