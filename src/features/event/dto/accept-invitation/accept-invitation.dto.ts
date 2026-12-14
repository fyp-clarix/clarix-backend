import { z } from 'zod';
import { positiveQuantitySchema } from '../../../../common/schemas.js';

const contributionRows = z
  .array(z.strictObject({ inventoryId: z.uuid(), quantity: positiveQuantitySchema }))
  .max(50)
  .refine((rows) => new Set(rows.map((row) => row.inventoryId)).size === rows.length, {
    message: 'Each inventory row may be declared once',
  });

// Declares owner-labelled stock from the organization's own inventory. Optional: the minimum
// contribution is zero (2026-11-22 decision). Each inventory row may appear once.
export const acceptInvitationSchema = z.strictObject({
  contributions: contributionRows.default([]),
});

export type AcceptInvitationDto = z.output<typeof acceptInvitationSchema>;

// More stock for an event the organization already takes part in (2026-12-14): the same rows, at least one.
export const contributeStockSchema = z.strictObject({
  contributions: contributionRows.refine((rows) => rows.length > 0, { message: 'Declare at least one row' }),
});

export type ContributeStockDto = z.output<typeof contributeStockSchema>;
