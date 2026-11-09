import { z } from "zod";
import { OrganizationType, VerificationStatus } from "../../../generated/prisma/enums.js";

// The applicant's own view of an application: returned by POST /organizations and
// GET /organizations/applications/mine. Includes the applicant's own evidence reference.
export const orgApplicationResponseSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
  type: z.enum(OrganizationType),
  verificationStatus: z.enum(VerificationStatus),
  verificationEvidenceRef: z.string().nullable(),
  reviewReason: z.string().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});

export type OrgApplicationResponseDto = z.output<typeof orgApplicationResponseSchema>;
