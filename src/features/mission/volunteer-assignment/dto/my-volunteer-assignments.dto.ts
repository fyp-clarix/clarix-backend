import { z } from 'zod';
import {
  MissionStatus,
  VolunteerAssignmentStatus,
} from '../../../../generated/prisma/enums.js';
import { quantitySchema } from '../../../../common/schemas.js';

// A volunteer's own offers and accepted missions, with enough of the mission to decide.
export const myVolunteerAssignmentSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(VolunteerAssignmentStatus),
  offeredAt: z.iso.datetime(),
  acceptedAt: z.iso.datetime().nullable(),
  mission: z.strictObject({
    id: z.uuid(),
    status: z.enum(MissionStatus),
    quantity: quantitySchema,
    item: z.strictObject({ description: z.string(), unit: z.string() }),
    request: z.strictObject({
      title: z.string(),
      location: z.strictObject({ name: z.string(), publicAddress: z.string() }),
    }),
    event: z.strictObject({ id: z.uuid(), title: z.string() }),
  }),
});

export const listMyVolunteerAssignmentsQuerySchema = z.strictObject({
  // Without a status, the open ones: OFFERED and ACCEPTED.
  status: z.enum(VolunteerAssignmentStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listMyVolunteerAssignmentsResponseSchema = z.strictObject({
  items: z.array(myVolunteerAssignmentSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type MyVolunteerAssignmentDto = z.output<
  typeof myVolunteerAssignmentSchema
>;
export type ListMyVolunteerAssignmentsQueryDto = z.output<
  typeof listMyVolunteerAssignmentsQuerySchema
>;
export type ListMyVolunteerAssignmentsResponseDto = z.output<
  typeof listMyVolunteerAssignmentsResponseSchema
>;
