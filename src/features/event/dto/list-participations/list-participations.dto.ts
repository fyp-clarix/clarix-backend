import { z } from 'zod';
import { ParticipationStatus } from '../../../../generated/prisma/enums.js';

// Without ?status, the open ones: PENDING invitations and ACTIVE participations.
export const listParticipationsQuerySchema = z.strictObject({
  status: z.enum(ParticipationStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListParticipationsQueryDto = z.output<typeof listParticipationsQuerySchema>;
