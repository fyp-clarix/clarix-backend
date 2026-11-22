import { z } from 'zod';
import { AccountStatus, PlatformRole } from '../../../../generated/prisma/enums.js';

// No phone: it is private to the owner and staff handling its requests.
export const adminAccountSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  displayName: z.string(),
  // The profile picture; null shows the placeholder.
  avatarUrl: z.string().nullable(),
  platformRole: z.enum(PlatformRole),
  status: z.enum(AccountStatus),
  createdAt: z.iso.datetime(),
});

export const listAccountsResponseSchema = z.strictObject({
  items: z.array(adminAccountSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type ListAccountsResponseDto = z.output<typeof listAccountsResponseSchema>;
