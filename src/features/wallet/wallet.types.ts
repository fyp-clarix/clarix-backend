import { z } from 'zod';

export const walletAddressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/)
  .transform((address) => address.toLowerCase());

// The existing encryption routine encrypts the 66-character 0x private key.
export const generatedWalletSchema = z.strictObject({
  address: walletAddressSchema,
  keyVersion: z.number().int().min(1),
  encryptedPrivateKey: z.strictObject({
    iv: z.hex().length(24),
    encryptedKey: z.hex().length(132),
    authTag: z.hex().length(32),
  }),
});

export type EncryptedPayload = z.infer<
  typeof generatedWalletSchema
>['encryptedPrivateKey'];
export type GeneratedWallet = z.infer<typeof generatedWalletSchema>;
