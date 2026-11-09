import { z } from "zod";
import { emailSchema } from "../../../../../common/schemas.js";
import { MembershipRole } from "../../../../../generated/prisma/enums.js";

// Adds an existing registered account directly, without invitation.
export const addMemberSchema = z.strictObject({
  email: emailSchema,
  role: z.enum(MembershipRole),
});

export type AddMemberDto = z.output<typeof addMemberSchema>;
