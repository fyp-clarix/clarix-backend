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

// Public counts for the directory (2026-12-01): only facts the public profile already shows.
export const orgDirectoryEntrySchema = orgPublicSchema.extend({
  verifiedAt: z.iso.datetime().nullable(),
  eventsLed: z.number().int(),
  eventsJoined: z.number().int(),
  // Events with status ACTIVE this organization is taking part in, as lead or participant.
  activeEvents: z.number().int(),
  missionsCompleted: z.number().int(),
});

export const orgListPublicResponseSchema = z.strictObject({
  items: z.array(orgDirectoryEntrySchema),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  // Across every verified organization, for the directory header.
  totals: z.strictObject({ verified: z.number().int(), activeNow: z.number().int(), missionsCompleted: z.number().int() }),
});

export type OrgListPublicResponseDto = z.output<typeof orgListPublicResponseSchema>;
