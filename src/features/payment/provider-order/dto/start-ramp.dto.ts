import { z } from 'zod';

// ProviderOrder.fiatAmount is Decimal(12,2): sent as a string so JSON keeps the exact value.
const fiatAmountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Amount must be a number with at most 2 decimal places')
  .refine((value) => /[1-9]/.test(value), 'Amount must be above 0');

// TRNSK has 18 decimals; ChainService refuses anything finer.
const tokenAmountSchema = z
  .string()
  .trim()
  .regex(/^\d{1,20}(\.\d{1,18})?$/, 'Amount must be a number with at most 18 decimal places')
  .refine((value) => /[1-9]/.test(value), 'Amount must be above 0');

// Buy TRNSK into the caller's own personal wallet. The amount is what they pay, in TRANSAK_FIAT_CURRENCY;
// what arrives is decided by Transak's quote and verified on-chain.
export const startOnRampSchema = z.strictObject({
  fiatAmount: fiatAmountSchema.meta({ example: '100.00' }),
});

// Sell TRNSK from a personal or organization wallet for fiat paid to a bank account the user gives
// Transak. The service checks the wallet holds this much; the payout is decided by Transak's quote.
export const startOffRampSchema = z.strictObject({
  tokenAmount: tokenAmountSchema.meta({ example: '50' }),
});

export type StartOnRampDto = z.output<typeof startOnRampSchema>;
export type StartOffRampDto = z.output<typeof startOffRampSchema>;
