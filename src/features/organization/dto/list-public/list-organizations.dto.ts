import { z } from "zod";

export const orgListPublicQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

export type OrgListPublicQueryDto = z.output<typeof orgListPublicQuerySchema>;
