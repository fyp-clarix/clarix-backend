import { z } from "zod";
import { OrganizationType } from "../../../../generated/prisma/enums.js";

// Public, signed-out view of VERIFIED organizations only. Never add the applicant, the evidence
// reference or the review reason here; strictObject rejects any extra field the service returns.
export const orgPublicSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  type: z.enum(OrganizationType),
  // The organization's logo; null shows the placeholder.
  logoUrl: z.string().nullable(),
});

export const orgListPublicResponseSchema = z.strictObject({
  items: z.array(orgPublicSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type OrgListPublicResponseDto = z.output<typeof orgListPublicResponseSchema>;
