import { z } from "zod";
import { displayNameSchema, emailSchema, phoneSchema } from "../../common/schemas.js";
import { AccountStatus } from "../../generated/prisma/enums.js";

// Registration only: platformRole and status come from the column defaults (MEMBER, ACTIVE).
export const createAccountSchema = z.strictObject({
  email: emailSchema,
  passwordHash: z.string().startsWith("$argon2id$").max(255),
  displayName: displayNameSchema,
  phone: phoneSchema.optional(),
});

export type CreateAccountInput = z.input<typeof createAccountSchema>;

export const listAccountsSchema = z.strictObject({
  status: z.enum(AccountStatus).optional(),
  // Case-insensitive substring of email or display name.
  search: z.string().trim().min(1).max(100).optional(),
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).default(0),
});

export type ListAccountsInput = z.input<typeof listAccountsSchema>;
