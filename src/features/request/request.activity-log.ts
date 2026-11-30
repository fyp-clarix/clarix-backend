import { z } from 'zod';
import { ItemType } from '../../generated/prisma/enums.js';
import { quantitySchema as quantity } from '../../common/schemas.js';

// Activity-log actions written by the request feature. Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
// Titles and descriptions are free text, so the log records only that they changed, never their words.

const base = {
  actorId: z.uuid(),
  subjectId: z.uuid(),
  correlationId: z.uuid().optional(),
};

const changedText = <T extends [string, ...string[]]>(fields: T) => z.array(z.enum(fields)).min(1).optional();

// The safe, structured terms of an item: what an edit may change and the log may show.
const itemTerms = z.strictObject({
  categoryId: z.uuid().optional(),
  type: z.enum(ItemType).optional(),
  unit: z.string().min(1).max(30).optional(),
  targetQuantity: quantity.optional(),
  fundsRecipientWalletId: z.uuid().nullable().optional(),
});

export const requestActivityLogActions = {
  AID_REQUEST_CREATED: z.strictObject({
    ...base,
    action: z.literal('AID_REQUEST_CREATED'),
    subjectType: z.literal('AidRequest'),
    safeAfter: z.strictObject({
      // null for an appeal (2026-12-01).
      eventId: z.uuid().nullable(),
      requestingOrganizationId: z.uuid().nullable(),
      locationId: z.uuid(),
      status: z.literal('OPEN'),
    }),
  }),
  AID_REQUEST_UPDATED: z
    .strictObject({
      ...base,
      action: z.literal('AID_REQUEST_UPDATED'),
      subjectType: z.literal('AidRequest'),
      safeBefore: z.strictObject({ locationId: z.uuid().optional() }),
      safeAfter: z.strictObject({ locationId: z.uuid().optional(), changedText: changedText(['title', 'description']) }),
    })
    .refine((input) => input.safeAfter.locationId !== undefined || input.safeAfter.changedText !== undefined, {
      message: 'A request update must change something',
      path: ['safeAfter'],
    }),
  // One per item, on creation with its request or added later; shares the request's correlation id on creation.
  REQUEST_ITEM_ADDED: z.strictObject({
    ...base,
    action: z.literal('REQUEST_ITEM_ADDED'),
    subjectType: z.literal('RequestItem'),
    safeAfter: z.strictObject({
      requestId: z.uuid(),
      categoryId: z.uuid(),
      type: z.enum(ItemType),
      unit: z.string().min(1).max(30),
      targetQuantity: quantity,
      fundsRecipientWalletId: z.uuid().nullable(),
      status: z.literal('OPEN'),
    }),
  }),
  REQUEST_ITEM_UPDATED: z
    .strictObject({
      ...base,
      action: z.literal('REQUEST_ITEM_UPDATED'),
      subjectType: z.literal('RequestItem'),
      safeBefore: itemTerms,
      safeAfter: itemTerms.extend({ changedText: changedText(['description']) }),
    })
    .refine((input) => Object.keys(input.safeAfter).length > 0, { message: 'An item update must change something', path: ['safeAfter'] }),
} as const;
