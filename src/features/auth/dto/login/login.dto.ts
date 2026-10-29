import { z } from "zod";
import { emailSchema, passwordSchema } from "../../../../common/schemas.js";

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
});

export type LoginDto = z.output<typeof loginSchema>;
