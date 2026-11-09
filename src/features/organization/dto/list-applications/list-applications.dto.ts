import { z } from "zod";
import { VerificationStatus } from "../../../../generated/prisma/enums.js";

// Query strings arrive as text, so numbers are coerced here.
export const orgListApplicationsQuerySchema = z.strictObject({
  status: z.enum(VerificationStatus).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type OrgListApplicationsQueryDto = z.output<typeof orgListApplicationsQuerySchema>;
