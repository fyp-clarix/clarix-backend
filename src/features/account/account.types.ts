import { z } from "zod";
import { emailSchema } from "../../common/schemas.js";

// Registration only: platformRole and status come from the column defaults (MEMBER, ACTIVE).
export const createAccountSchema = z.strictObject({
  email: emailSchema,
  passwordHash: z.string().startsWith("$argon2id$").max(255),
});

export type CreateAccountInput = z.input<typeof createAccountSchema>;
