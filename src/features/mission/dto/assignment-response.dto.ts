import { z } from 'zod';
import { EventAssignmentStatus } from '../../../generated/prisma/enums.js';
import { quantitySchema } from '../../../common/schemas.js';

const organization = z.strictObject({ id: z.uuid(), name: z.string(), logoUrl: z.string().nullable() });

// A proposed portion as both organizations see it. Decisions are the organizations' (2026-11-25), so
// the response names the stock owner, not the person who decided; the activity log keeps who acted.
export const assignmentResponseSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(EventAssignmentStatus),
  quantity: quantitySchema,
  eventId: z.uuid(),
  item: z.strictObject({
    id: z.uuid(),
    description: z.string(),
    unit: z.string(),
    category: z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() }),
    request: z.strictObject({ id: z.uuid(), title: z.string() }),
  }),
  stock: z.strictObject({
    contributionId: z.uuid(),
    owner: organization,
    inventory: z.strictObject({ id: z.uuid(), name: z.string(), unit: z.string(), imageUrl: z.string().nullable() }),
  }),
  // Set once the owner accepts: the commitment and its mission.
  missionId: z.uuid().nullable(),
  createdAt: z.iso.datetime(),
  ownerDecidedAt: z.iso.datetime().nullable(),
});

export const listAssignmentsQuerySchema = z.strictObject({
  // Without a status, the ones still waiting: PROPOSED.
  status: z.enum(EventAssignmentStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listAssignmentsResponseSchema = z.strictObject({
  items: z.array(assignmentResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type AssignmentResponseDto = z.output<typeof assignmentResponseSchema>;
export type ListAssignmentsQueryDto = z.output<typeof listAssignmentsQuerySchema>;
export type ListAssignmentsResponseDto = z.output<typeof listAssignmentsResponseSchema>;
