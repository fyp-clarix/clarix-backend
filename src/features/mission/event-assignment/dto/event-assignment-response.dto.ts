import { z } from 'zod';
import {
  EventAssignmentStatus,
  MissionStatus,
} from '../../../../generated/prisma/enums.js';
import { quantitySchema } from '../../../../common/schemas.js';

const organization = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  logoUrl: z.string().nullable(),
});

// A proposed portion as both organizations see it. Decisions are the organizations' (2026-11-25), so
// the response names the stock owner, not the person who decided; the activity log keeps who acted.
export const eventAssignmentResponseSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(EventAssignmentStatus),
  quantity: quantitySchema,
  // The stock owner's list spans events, so each proposal names its event.
  event: z.strictObject({ id: z.uuid(), title: z.string() }),
  item: z.strictObject({
    id: z.uuid(),
    description: z.string(),
    unit: z.string(),
    category: z.strictObject({
      id: z.uuid(),
      code: z.string(),
      name: z.string(),
    }),
    request: z.strictObject({ id: z.uuid(), title: z.string() }),
  }),
  stock: z.strictObject({
    contributionId: z.uuid(),
    // What the contribution has left now, in the event; an accepted proposal has already been taken from it.
    remainingQuantity: quantitySchema,
    owner: organization,
    inventory: z.strictObject({
      id: z.uuid(),
      name: z.string(),
      unit: z.string(),
      imageUrl: z.string().nullable(),
    }),
  }),
  // Set once the owner accepts: the commitment and its mission.
  missionId: z.uuid().nullable(),
  // Its mission's state (2026-12-14), so every viewer can leave a cancelled portion out of what an item has.
  missionStatus: z.enum(MissionStatus).nullable(),
  createdAt: z.iso.datetime(),
  ownerDecidedAt: z.iso.datetime().nullable(),
});

export const listEventAssignmentsQuerySchema = z.strictObject({
  // Without a status, the ones still waiting: PROPOSED.
  status: z.enum(EventAssignmentStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listEventAssignmentsResponseSchema = z.strictObject({
  items: z.array(eventAssignmentResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type EventAssignmentResponseDto = z.output<
  typeof eventAssignmentResponseSchema
>;
export type ListEventAssignmentsQueryDto = z.output<
  typeof listEventAssignmentsQuerySchema
>;
export type ListEventAssignmentsResponseDto = z.output<
  typeof listEventAssignmentsResponseSchema
>;
