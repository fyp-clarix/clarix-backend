import { z } from "zod";
import { OrganizationType } from "../../../../generated/prisma/enums.js";

export const ORG_LIST_SORTS = ["ACTIVE", "NAME", "NEWEST"] as const;

export const orgListPublicQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  type: z.enum(OrganizationType).optional(),
  // ACTIVE: leading or taking part in an active event first, then by missions completed (2026-12-01).
  sort: z.enum(ORG_LIST_SORTS).default("NAME"),
  q: z.string().trim().max(100).optional(),
});

export type OrgListPublicQueryDto = z.output<typeof orgListPublicQuerySchema>;
