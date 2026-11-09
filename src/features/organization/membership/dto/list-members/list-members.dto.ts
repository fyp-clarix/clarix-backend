import { z } from "zod";
import { MembershipStatus } from "../../../../../generated/prisma/enums.js";

// Query strings arrive as text, so numbers are coerced here. Without ?status, ACTIVE members only.
export const listMembersQuerySchema = z.strictObject({
  status: z.enum(MembershipStatus).default(MembershipStatus.ACTIVE),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export type ListMembersQueryDto = z.output<typeof listMembersQuerySchema>;
