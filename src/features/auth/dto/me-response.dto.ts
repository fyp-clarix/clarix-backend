import { z } from 'zod';
import { PlatformRole } from '../../../generated/prisma/enums.js';

// Never add key material (private key, ciphertext, keyVersion) or passwordHash here.
export const meResponseSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  displayName: z.string(),
  phone: z.string().nullable(),
  platformRole: z.enum(PlatformRole),
  walletAddress: z.string().meta({
    example: '0x0000000000000000000000000000000000000000',
  }),
});

export type MeResponseDto = z.output<typeof meResponseSchema>;
