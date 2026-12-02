import { z } from 'zod';

// The contribution leaderboard (2026-12-02). Only completed contributions count: delivery missions an organization
// completed, missions a person volunteered on that were completed, and confirmed donations.

export const LEADERBOARD_POINTS = {
  delivery: 10,
  volunteer: 5,
  perUsdc: 1,
} as const;

export const leaderboardQuerySchema = z.strictObject({
  scope: z.enum(['all', 'organizations', 'people']).default('all'),
  kind: z
    .enum(['all', 'deliveries', 'volunteering', 'donations'])
    .default('all'),
  category: z
    .string()
    .min(1)
    .max(50)
    .optional()
    .meta({ description: 'A resource category code' }),
  eventId: z.uuid().optional(),
  period: z.enum(['all', 'year', '30d', '7d']).default('all'),
  sort: z.enum(['points', 'missions', 'donated']).default('points'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type LeaderboardQueryDto = z.infer<typeof leaderboardQuerySchema>;

const contribution = z.strictObject({
  type: z.enum(['DELIVERY', 'VOLUNTEER', 'DONATION']),
  itemDescription: z.string(),
  requestTitle: z.string(),
  eventTitle: z.string().nullable(),
  category: z.strictObject({ code: z.string(), name: z.string() }),
  tokenAmount: z
    .string()
    .nullable()
    .meta({ description: 'Donations only: the TRNSK amount, shown as USDC' }),
  at: z.iso.datetime(),
});

export const leaderboardEntrySchema = z.strictObject({
  rank: z.number().int().meta({ description: 'Shared by ties (1, 2, 2, 4)' }),
  kind: z.enum(['ORGANIZATION', 'PERSON']),
  id: z.uuid(),
  name: z.string(),
  pictureUrl: z
    .string()
    .nullable()
    .meta({
      description:
        "An organization's logo; a person's picture only on the signed-in route",
    }),
  points: z.number(),
  deliveries: z.number().int(),
  volunteerMissions: z.number().int(),
  donated: z
    .string()
    .meta({
      description: 'Confirmed donations, TRNSK (USDC on screen)',
      example: '25.5',
    }),
  contributions: z.number().int(),
  categories: z
    .array(
      z.strictObject({
        code: z.string(),
        name: z.string(),
        count: z.number().int(),
      }),
    )
    .meta({ description: 'Most contributed first' }),
  recent: z
    .array(contribution)
    .meta({ description: 'Up to five, newest first' }),
  lastAt: z.iso.datetime(),
});

export const leaderboardSchema = z.strictObject({
  asOf: z.iso.datetime(),
  points: z.strictObject({
    delivery: z.number(),
    volunteer: z.number(),
    perUsdc: z.number(),
  }),
  participants: z
    .number()
    .int()
    .meta({
      description:
        'Everyone with a contribution under these filters, before the limit',
    }),
  totals: z.strictObject({
    points: z.number(),
    deliveries: z.number().int(),
    volunteerMissions: z.number().int(),
    donated: z.string(),
  }),
  items: z.array(leaderboardEntrySchema),
});

export type LeaderboardEntryDto = z.infer<typeof leaderboardEntrySchema>;
export type LeaderboardDto = z.infer<typeof leaderboardSchema>;
