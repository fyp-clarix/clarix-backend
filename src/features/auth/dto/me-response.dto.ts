import { z } from 'zod';
import { MembershipRole, PlatformRole } from '../../../generated/prisma/enums.js';

// Never add key material (private key, ciphertext, keyVersion) or passwordHash here.
export const meResponseSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  displayName: z.string(),
  // The profile picture; null shows the placeholder.
  avatarUrl: z.string().nullable(),
  phone: z.string().nullable(),
  platformRole: z.enum(PlatformRole),
  walletAddress: z.string().meta({
    example: '0x0000000000000000000000000000000000000000',
  }),
  // The account's ACTIVE organization membership; null when it has none.
  membership: z
    .strictObject({
      organizationId: z.uuid(),
      organizationName: z.string(),
      organizationLogoUrl: z.string().nullable(),
      role: z.enum(MembershipRole),
      volunteerEnabled: z.boolean(),
    })
    .nullable(),
});

export type MeResponseDto = z.output<typeof meResponseSchema>;
