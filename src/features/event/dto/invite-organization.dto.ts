import { z } from 'zod';

// Both invitations name one organization; it must be VERIFIED.
export const inviteOrganizationSchema = z.strictObject({
  organizationId: z.uuid(),
});

export type InviteOrganizationDto = z.output<typeof inviteOrganizationSchema>;
