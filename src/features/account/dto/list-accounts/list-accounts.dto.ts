import { z } from 'zod';
import { AccountStatus } from '../../../../generated/prisma/enums.js';

// Query strings arrive as text, so numbers are coerced here; AccountService re-validates.
export const listAccountsQuerySchema = z.strictObject({
  status: z.enum(AccountStatus).optional(),
  search: z.string().trim().min(1).max(100).optional().meta({ description: 'Case-insensitive match on email or display name' }),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListAccountsQueryDto = z.output<typeof listAccountsQuerySchema>;
