import { z } from 'zod';
import {
  CommitmentStatus,
  MissionStatus,
  VolunteerAssignmentStatus,
} from '../../../generated/prisma/enums.js';
import { quantitySchema } from '../../../common/schemas.js';

export const volunteerResponseSchema = z.strictObject({
  id: z.uuid().meta({
    description:
      'Volunteer assignment id, used in /volunteer-assignments/{id} routes',
  }),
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

// What the signed-in account may do with this mission, so the frontend shows only the controls that will
// work. Convenience only: every route checks again.
export const missionViewerSchema = z.strictObject({
  canSeePhotos: z.boolean(),
  canCancel: z.boolean(),
  canOffer: z
    .boolean()
    .meta({ description: 'May offer the mission to its own volunteers' }),
  canComplete: z
    .boolean()
    .meta({ description: 'An accepted volunteer of a mission in progress' }),
  // The account's own open offer on this mission, to accept or decline it here.
  myOffer: z
    .strictObject({ id: z.uuid(), status: z.enum(VolunteerAssignmentStatus) })
    .nullable(),
});

// One accepted portion: its commitment, mission, volunteers and outcome.
export const missionResponseSchema = z.strictObject({
  id: z.uuid(),
  status: z.enum(MissionStatus),
  eventId: z.uuid(),
  event: z.strictObject({ id: z.uuid(), title: z.string() }),
  contributor: z.strictObject({
    id: z.uuid(),
    name: z.string(),
    logoUrl: z.string().nullable(),
  }),
  commitment: z.strictObject({
    id: z.uuid(),
    status: z.enum(CommitmentStatus),
    acceptedQuantity: quantitySchema,
    cancelledAt: z.iso.datetime().nullable(),
    cancellationReason: z.string().nullable(),
  }),
  volunteerCap: z.number().nullable().meta({
    description:
      'Most volunteers who may accept: the head count of a "person" service portion; null means no limit',
  }),
  item: z.strictObject({
    id: z.uuid(),
    description: z.string(),
    unit: z.string(),
    category: z.strictObject({
      id: z.uuid(),
      code: z.string(),
      name: z.string(),
    }),
  }),
  request: z.strictObject({
    id: z.uuid(),
    title: z.string(),
    location: z.strictObject({
      id: z.uuid(),
      name: z.string(),
      publicAddress: z.string(),
      latitude: z.number(),
      longitude: z.number(),
    }),
  }),
  // The site its stock left from (2026-12-14); null for a portion not made from declared event stock.
  origin: z
    .strictObject({
      id: z.uuid(),
      name: z.string(),
      latitude: z.number(),
      longitude: z.number(),
    })
    .nullable(),
  volunteers: z.array(volunteerResponseSchema),
  completion: completionResponseSchema.nullable(),
  createdAt: z.iso.datetime(),
  completedAt: z.iso.datetime().nullable(),
  viewer: missionViewerSchema,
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

// Every portion of one request, in any state, for its requester; not paginated (a request has few).
export const requestMissionsResponseSchema = z.strictObject({
  items: z.array(missionResponseSchema),
});

export type VolunteerResponseDto = z.output<typeof volunteerResponseSchema>;
export type CompletionResponseDto = z.output<typeof completionResponseSchema>;
export type MissionResponseDto = z.output<typeof missionResponseSchema>;

// The request item's portions, for the mission page to show this mission's share among them (2026-12-03).
export const itemPortionsSchema = z.strictObject({
  target: quantitySchema,
  unit: z.string(),
  items: z
    .array(
      z.strictObject({
        commitmentId: z.uuid(),
        quantity: quantitySchema.meta({
          description: 'Accepted less any cancelled part',
        }),
        state: z.enum(['DONE', 'ON_THE_WAY']),
        mine: z.boolean().meta({ description: "This mission's own portion" }),
        organization: z.strictObject({ id: z.uuid(), name: z.string() }),
      }),
    )
    .meta({
      description:
        'Done portions first (in order of completion), then those on the way (in order of acceptance); cancelled ones left out',
    }),
});
export type ItemPortionsDto = z.output<typeof itemPortionsSchema>;
export type ListMissionsQueryDto = z.output<typeof listMissionsQuerySchema>;
export type ListMissionsResponseDto = z.output<
  typeof listMissionsResponseSchema
>;
export type MissionViewerDto = z.output<typeof missionViewerSchema>;
export type RequestMissionsResponseDto = z.output<
  typeof requestMissionsResponseSchema
>;
