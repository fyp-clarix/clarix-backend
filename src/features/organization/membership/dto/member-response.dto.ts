import { z } from "zod";
import { MembershipRole, MembershipStatus } from "../../../../generated/prisma/enums.js";

// One member as other members of the same organization see it: returned by the member list,
// add and update. The phone is left out: it is private to the owner and staff handling its requests.
export const memberResponseSchema = z.strictObject({
  id: z.uuid().meta({ description: 'Membership id, used in /members/{membershipId} routes' }),
  accountId: z.uuid(),
  displayName: z.string(),
  email: z.email(),
  // The profile picture; null shows the placeholder.
  avatarUrl: z.string().nullable(),
  role: z.enum(MembershipRole),
  status: z.enum(MembershipStatus),
  volunteerEnabled: z.boolean(),
  joinedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
});

export type MemberResponseDto = z.output<typeof memberResponseSchema>;
