import { z } from 'zod';
import { AidRequestStatus, EventStatus, ItemType, RequestItemStatus } from '../../../generated/prisma/enums.js';
import { donationReceiptSchema } from '../../donation/dto/donation-response.dto.js';

// Exact decimal strings: Decimal(38,18) targets, sent without trailing zeros.
const amount = z.string().meta({ example: '100.5' });

export const requestLocationSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  publicAddress: z.string(),
  // The town or district; null for a place added before areas existed.
  area: z.string().nullable(),
  latitude: z.number(),
  longitude: z.number(),
});

// Progress kept apart, as the fulfilment journey requires: completed, committed (reserved, not delivered)
// and still available to commit. Funds have no commitments: their confirmed donations count as completed.
export const itemProgressSchema = z.strictObject({
  completedQuantity: amount,
  committedQuantity: amount.meta({ description: 'Goods or services reserved by active commitments; always 0 for funds (money is never committed)' }),
  pendingQuantity: amount.meta({ description: 'Donations sent and waiting for their receipt (funds only; 0 otherwise). Shown as pending until confirmed' }),
  availableQuantity: amount.meta({ description: 'What is still open to give: the target less completed, committed and pending donations' }),
});

// Completed portions and their photos, as counts only: the photos themselves go to the requester, the
// contributor and its volunteers through /missions. Labelled contributor-submitted, never independently verified.
export const itemProofSchema = z.strictObject({
  completedPortions: z.number().int(),
  photoCount: z.number().int(),
  label: z.literal('contributor-submitted'),
});

export const requestItemResponseSchema = z.strictObject({
  id: z.uuid(),
  type: z.enum(ItemType),
  category: z.strictObject({ id: z.uuid(), code: z.string(), name: z.string() }),
  description: z.string(),
  targetQuantity: amount,
  unit: z.string(),
  status: z.enum(RequestItemStatus),
  // True once a commitment or donation exists: category, unit, type and recipient are then fixed,
  // and the target may only go up.
  hasContribution: z.boolean(),
  progress: itemProgressSchema,
  proof: itemProofSchema,
  // Confirmed donations to a funds item, newest first; empty for goods and services. Public: no donor data.
  receipts: z.array(donationReceiptSchema),
});

// Who asks. A member request never names the member publicly; an organization request names the organization.
export const requesterSchema = z.strictObject({
  type: z.enum(['MEMBER', 'ORGANIZATION']),
  organization: z.strictObject({ id: z.uuid(), name: z.string(), logoUrl: z.string().nullable() }).nullable(),
});

// The managing view: for the submitter of a member request, members of the requesting organization,
// and the system admin.
export const requestResponseSchema = z.strictObject({
  id: z.uuid(),
  // null for an appeal: a funds-only request outside any event (2026-12-01).
  event: z.strictObject({ id: z.uuid(), title: z.string(), status: z.enum(EventStatus) }).nullable(),
  title: z.string(),
  description: z.string(),
  status: z.enum(AidRequestStatus),
  location: requestLocationSchema,
  requester: requesterSchema,
  // The managing view only; the public view never names or pictures the submitter.
  submittedBy: z.strictObject({ id: z.uuid(), displayName: z.string(), avatarUrl: z.string().nullable() }),
  items: z.array(requestItemResponseSchema),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const listRequestsResponseSchema = z.strictObject({
  items: z.array(requestResponseSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type RequestItemResponseDto = z.output<typeof requestItemResponseSchema>;
export type RequestResponseDto = z.output<typeof requestResponseSchema>;
export type ListRequestsResponseDto = z.output<typeof listRequestsResponseSchema>;
