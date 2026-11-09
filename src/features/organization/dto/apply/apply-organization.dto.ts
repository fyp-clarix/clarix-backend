import { z } from "zod";
import { OrganizationType } from "../../../../generated/prisma/enums.js";

export const orgApplySchema = z.strictObject({
  name: z.string().trim().min(1).max(200).meta({ example: 'Pertubuhan Bantuan Contoh' }),
  type: z.enum(OrganizationType),
  // Private: shown only to the applicant and system administrators, never publicly or in activity-log payloads.
  verificationEvidenceRef: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .meta({ example: 'Synthetic ROS registration PPM-001-10-01012020' }),
});

export type OrgApplyDto = z.output<typeof orgApplySchema>;
