import { z } from 'zod';
import { CommitmentStatus, MissionStatus, VolunteerAssignmentStatus } from '../../../generated/prisma/enums.js';
import { quantitySchema } from '../../../common/schemas.js';

export const volunteerResponseSchema = z.strictObject({
  id: z.uuid().meta({ description: 'Volunteer assignment id, used in /volunteer-assignments/{id} routes' }),
  membershipId: z.uuid(),
  displayName: z.string(),
  avatarUrl: z.string().nullable(),
  status: z.enum(VolunteerAssignmentStatus),
  offeredAt: z.iso.datetime(),
  acceptedAt: z.iso.datetime().nullable(),
});

// Completion proof. Everyone sees that it exists and how many photos; only the requester, the mission's
// accepted volunteers, the contributing organization and the system admin get the photo ids to stream
// (2026-11-25). Accepted proof is labelled contributor-submitted: it is not independent verification.
export const completionResponseSchema = z.strictObject({
  submittedAt: z.iso.datetime(),
  claimedQuantity: quantitySchema,
  photoCount: z.number().int(),
  // Empty for viewers who may not see the photos.
  photos: z.array(z.strictObject({ id: z.uuid(), url: z.string() })),
  label: z.literal('contributor-submitted'),
});

// One accepted portion: its commitment, mission, volunteers and outcome.
export const missionResponseSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(MissionStatus),
  eventId: z.uuid(),
  contributor: z.strictObject({ id: z.uuid(), name: z.string(), logoUrl: z.string().nullable() }),
  commitment: z.strictObject({
    id: z.uuid(),
    status: z.enum(CommitmentStatus),
    acceptedQuantity: quantitySchema,
    cancelledAt: z.iso.datetime().nullable(),
    cancellationReason: z.string().nullable(),
  }),
  item: z.strictObject({
    id: z.uuid(),
    description: z.string(),
    unit: z.string(),
    category: z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() }),
  }),
  request: z.strictObject({
    id: z.uuid(),
    title: z.string(),
    location: z.strictObject({ id: z.uuid(), name: z.string(), publicAddress: z.string() }),
  }),
  volunteers: z.array(volunteerResponseSchema),
  completion: completionResponseSchema.nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
});

export const listMissionsQuerySchema = z.strictObject({
  // Without a status, the open ones: CREATED and IN_PROGRESS.
  status: z.enum(MissionStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listMissionsResponseSchema = z.strictObject({
  items: z.array(missionResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type VolunteerResponseDto = z.output<typeof volunteerResponseSchema>;
export type CompletionResponseDto = z.output<typeof completionResponseSchema>;
export type MissionResponseDto = z.output<typeof missionResponseSchema>;
export type ListMissionsQueryDto = z.output<typeof listMissionsQuerySchema>;
export type ListMissionsResponseDto = z.output<typeof listMissionsResponseSchema>;
