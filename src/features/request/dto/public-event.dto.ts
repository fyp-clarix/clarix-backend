import { z } from 'zod';
import { AidRequestStatus, EventStatus, OrganizationType } from '../../../generated/prisma/enums.js';
import { requestItemResponseSchema, requestLocationSchema, requesterSchema } from './request-response.dto.js';

// The signed-out view. Never add an account, an email, a wallet or an organization's private fields here;
// strictObject rejects any extra field the service returns.

export const publicEventSummarySchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  description: z.string().nullable(),
  status: z.enum(EventStatus),
  coverUrl: z.string().nullable(),
  createdAt: z.iso.datetime(),
  leadOrganization: z.strictObject({ id: z.uuid(), name: z.string(), logoUrl: z.string().nullable() }).nullable(),
  requestCount: z.number().int(),
});

export const listPublicEventsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export const listPublicEventsResponseSchema = z.strictObject({
  items: z.array(publicEventSummarySchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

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
  event: publicEventSummarySchema.omit({ requestCount: true }),
  organizations: z.array(z.strictObject({ id: z.uuid(), name: z.string(), type: z.enum(OrganizationType), logoUrl: z.string().nullable(), role: z.enum(['LEAD', 'PARTICIPANT']) })),
  requests: z.array(publicRequestSchema),
});

export type ListPublicEventsQueryDto = z.output<typeof listPublicEventsQuerySchema>;
export type ListPublicEventsResponseDto = z.output<typeof listPublicEventsResponseSchema>;
export type PublicEventSummaryDto = z.output<typeof publicEventSummarySchema>;
export type PublicRequestDto = z.output<typeof publicRequestSchema>;
export type PublicEventDetailDto = z.output<typeof publicEventDetailSchema>;
