import { z } from "zod";
import { MembershipRole } from "../../../../../generated/prisma/enums.js";

// Partial update of an ACTIVE membership; at least one field. Deactivation has its own route.
export const updateMemberSchema = z
  .strictObject({
    role: z.enum(MembershipRole).optional(),
    volunteerEnabled: z.boolean().optional(),
  })
  .refine((body) => body.role !== undefined || body.volunteerEnabled !== undefined, {
    message: 'Provide role, volunteerEnabled or both',
  });

export type UpdateMemberDto = z.output<typeof updateMemberSchema>;
