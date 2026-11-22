import { z } from 'zod';
import { positiveQuantitySchema } from '../../../../common/schemas.js';

// Declares owner-labelled stock from the organization's own inventory. Optional: the minimum
// contribution is zero (2026-11-22 decision). Each inventory row may appear once.
export const acceptInvitationSchema = z.strictObject({
  contributions: z
    .array(z.strictObject({ inventoryId: z.uuid(), quantity: positiveQuantitySchema }))
    .max(50)
    .default([])
    .refine((rows) => new Set(rows.map((row) => row.inventoryId)).size === rows.length, {
      message: 'Each inventory row may be declared once',
    }),
});

export type AcceptInvitationDto = z.output<typeof acceptInvitationSchema>;
