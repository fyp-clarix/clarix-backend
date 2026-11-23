import { z } from 'zod';
import { AidRequestStatus, EventStatus, OrganizationType } from '../../../generated/prisma/enums.js';
import { requestItemResponseSchema, requestLocationSchema, requesterSchema } from './request-response.dto.js';

// The signed-out view. Never add an account, an email, a wallet or an organization's private fields here;
// strictObject rejects any extra field the service returns.

const publicEventSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(EventStatus),
  coverUrl: z.string().nullable(),
  createdAt: z.iso.datetime(),
  leadOrganization: z.strictObject({ id: z.uuid(), name: z.string(), logoUrl: z.string().nullable() }).nullable(),
});

/** Public statuses: an event awaiting its lead is never public. */
export const PUBLIC_EVENT_STATUSES = [EventStatus.ACTIVE, EventStatus.PAUSED_AWAITING_LEAD, EventStatus.RECOVERY, EventStatus.CLOSED] as const;

// Counts of request items, never quantities, so different units are never added together. Closed items are left out.
const itemCountsSchema = z.strictObject({
  met: z.number().int().meta({ description: 'Items whose target is met' }),
  underway: z.number().int().meta({ description: 'Open items with something committed or completed' }),
  open: z.number().int().meta({ description: 'Open items with nothing committed yet' }),
});

export const publicEventSummarySchema = publicEventSchema.extend({
  requestCount: z.number().int(),
  // While the system admin features it on the home page hero.
  featured: z.boolean(),
  // Distinct towns of the event's request places, the most requested first.
  areas: z.array(z.string()),
  placeCount: z.number().int(),
  // Category codes that still need help (open items short of their target), the most common first.
  neededCategories: z.array(z.string()),
  itemCounts: itemCountsSchema,
});

export const listPublicEventsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(PUBLIC_EVENT_STATUSES).optional(),
  // Comma-separated category codes; an event matches when one of its open items needs any of them.
  categories: z
    .string()
    .trim()
    .transform((value) => [...new Set(value.split(',').map((code) => code.trim().toUpperCase()).filter(Boolean))])
    .pipe(z.array(z.string().regex(/^[A-Z_]{1,50}$/)).max(20))
    .optional()
    .meta({ example: 'FOOD,WATER' }),
  // Matches the event title or its lead organization's name.
  q: z.string().trim().max(100).optional(),
});

export const listPublicEventsResponseSchema = z.strictObject({
  items: z.array(publicEventSummarySchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  // How many events each status tab would show for the same categories and search.
  statusCounts: z.strictObject(Object.fromEntries(PUBLIC_EVENT_STATUSES.map((status) => [status, z.number().int()])) as Record<(typeof PUBLIC_EVENT_STATUSES)[number], z.ZodNumber>),
});

// Featured events for the home page hero; with none featured, the newest active events stand in.
export const featuredEventsResponseSchema = z.strictObject({
  source: z.enum(['FEATURED', 'NEWEST']),
  items: z.array(publicEventSummarySchema),
});

// One row per place and active event: where help is needed now.
export const publicPlaceSchema = z.strictObject({
  location: requestLocationSchema.omit({ publicAddress: true }),
  event: z.strictObject({ id: z.uuid(), title: z.string() }),
  requestCount: z.number().int(),
  openRequestCount: z.number().int(),
  // Something here is still short of its target and not fully committed.
  needsHelp: z.boolean(),
  neededCategories: z.array(z.string()),
});

export const listPublicPlacesResponseSchema = z.strictObject({ items: z.array(publicPlaceSchema) });

export const publicRequestSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  description: z.string(),
  status: z.enum(AidRequestStatus),
  location: requestLocationSchema,
  requester: requesterSchema,
  // No hasContribution: it is the requester's editing detail, not a public fact.
  items: z.array(requestItemResponseSchema.omit({ hasContribution: true })),
  createdAt: z.iso.datetime(),
});

export const publicEventDetailSchema = z.strictObject({
  event: publicEventSchema,
  organizations: z.array(z.strictObject({ id: z.uuid(), name: z.string(), type: z.enum(OrganizationType), logoUrl: z.string().nullable(), role: z.enum(['LEAD', 'PARTICIPANT']) })),
  requests: z.array(publicRequestSchema),
});

export type ListPublicEventsQueryDto = z.output<typeof listPublicEventsQuerySchema>;
export type ListPublicEventsResponseDto = z.output<typeof listPublicEventsResponseSchema>;
export type PublicEventSummaryDto = z.output<typeof publicEventSummarySchema>;
export type PublicRequestDto = z.output<typeof publicRequestSchema>;
export type PublicEventDetailDto = z.output<typeof publicEventDetailSchema>;
export type FeaturedEventsResponseDto = z.output<typeof featuredEventsResponseSchema>;
export type PublicPlaceDto = z.output<typeof publicPlaceSchema>;
export type ListPublicPlacesResponseDto = z.output<typeof listPublicPlacesResponseSchema>;
