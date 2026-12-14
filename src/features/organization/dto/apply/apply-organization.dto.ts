import { z } from "zod";
import { OrganizationType } from "../../../../generated/prisma/enums.js";

// One of the organization's own sites (2026-12-14): a warehouse, office or hall it works from. A public place only,
// never a home; its stock is held there once the organization is verified. The point must fall within Malaysia.
export const orgSiteInputSchema = z.strictObject({
  name: z.string().trim().min(1).max(200).meta({ example: 'Gudang Bantuan Kuantan' }),
  publicAddress: z.string().trim().min(1).max(500).meta({ example: 'Jalan Gambut, Kuantan, Pahang' }),
  area: z.string().trim().min(1).max(100).nullable().optional().meta({ example: 'Kuantan' }),
  latitude: z.number().min(0.8).max(7.5),
  longitude: z.number().min(99.5).max(119.5),
});

export type OrgSiteInputDto = z.output<typeof orgSiteInputSchema>;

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
  // Optional, up to ten.
  sites: z.array(orgSiteInputSchema).max(10).default([]),
});

export type OrgApplyDto = z.output<typeof orgApplySchema>;
