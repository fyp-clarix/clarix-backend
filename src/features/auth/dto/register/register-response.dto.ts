import { z } from 'zod';

// Never add key material (private key, ciphertext, keyVersion) or passwordHash here.
export const registerResponseSchema = z.strictObject({
  id: z.uuid(),
  email: z.email(),
  displayName: z.string(),
  walletAddress: z.string().meta({
    example: '0x0000000000000000000000000000000000000000',
  }),
});

export type RegisterResponseDto = z.output<typeof registerResponseSchema>;
