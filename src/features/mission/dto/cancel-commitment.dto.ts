import { z } from 'zod';

// Cancelling an unfinished portion needs a reason; it is kept on the commitment and in the log.
export const cancelCommitmentSchema = z.strictObject({
  reason: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .meta({ example: 'The road to the relief point is closed by flooding.' }),
});

export type CancelCommitmentDto = z.output<typeof cancelCommitmentSchema>;
