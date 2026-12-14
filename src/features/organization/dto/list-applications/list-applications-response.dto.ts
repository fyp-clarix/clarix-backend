import { z } from "zod";
import { locationSchema } from "../../../lookup/dto/list-locations-response.dto.js";
import { OrganizationType, VerificationStatus } from "../../../../generated/prisma/enums.js";

// System-administrator review view. The applicant's phone is left out: it is private to the
// owner and staff handling its requests.
export const orgReviewItemSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  type: z.enum(OrganizationType),
  verificationStatus: z.enum(VerificationStatus),
  verificationEvidenceRef: z.string().nullable(),
  reviewReason: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
  // The organization's own sites, declared when it applied.
  sites: z.array(locationSchema),
  applicant: z.strictObject({
    id: z.uuid(),
    email: z.email(),
    displayName: z.string(),
  }),
});

export const orgListApplicationsResponseSchema = z.strictObject({
  items: z.array(orgReviewItemSchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export type OrgListApplicationsResponseDto = z.output<typeof orgListApplicationsResponseSchema>;
