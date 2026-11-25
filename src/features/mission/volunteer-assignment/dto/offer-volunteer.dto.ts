import { z } from 'zod';

// The contributing organization offers its mission to one of its own active, volunteer-enabled members.
export const offerVolunteerSchema = z.strictObject({
  membershipId: z.uuid(),
});

export type OfferVolunteerDto = z.output<typeof offerVolunteerSchema>;
