import { z } from 'zod';

// Transak's webhook body: a JWT signed with our access token. Not strict, so a field Transak adds later
// doesn't refuse the delivery (it is never retried).
export const transakWebhookSchema = z.object({
  data: z.string().min(1).max(20_000),
});

export type TransakWebhookDto = z.output<typeof transakWebhookSchema>;
