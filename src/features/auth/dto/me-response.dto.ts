import { z } from 'zod';
import { PlatformRole } from '../../../generated/prisma/enums.js';

// Never add key material (private key, ciphertext, keyVersion) or passwordHash here.
export const meResponseSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  platformRole: z.enum(PlatformRole),
  walletAddress: z.string().meta({
    example: '0x0000000000000000000000000000000000000000',
  }),
});

export type MeResponseDto = z.output<typeof meResponseSchema>;
