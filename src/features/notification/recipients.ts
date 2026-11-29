import type { z } from 'zod';
import type { MembershipRole } from '../../generated/prisma/enums.js';
import type { recipientSchema } from './notification.schema.js';

export type Recipient = z.infer<typeof recipientSchema>;

// The recipient groups features use most, so "who hears about this" reads the same everywhere.
export const recipients = {
  account: (accountId: string): Recipient => ({ accountId }),

  roles: (organizationId: string, ...roles: MembershipRole[]): Recipient => ({ organizationId, roles }),

  systemAdmins: { systemAdmins: true } as Recipient,

  /** A request's own progress: the member who asked, or the requesting organization's coordinators and admins. */
  requester: (request: { submittedById: string; requestingOrganizationId: string | null }): Recipient =>
    request.requestingOrganizationId
      ? { organizationId: request.requestingOrganizationId, roles: ['ORG_ADMIN', 'LEAD_COORDINATOR', 'COORDINATOR'] }
      : { accountId: request.submittedById },

  /** The event lead's LEAD_COORDINATORs, who run its allocation; nobody while the event has no lead. */
  lead: (leadOrganizationId: string | null): Recipient[] =>
    leadOrganizationId ? [{ organizationId: leadOrganizationId, roles: ['LEAD_COORDINATOR'] }] : [],

  /** An organization's coordinators, who run its stock and missions. */
  coordinators: (organizationId: string): Recipient => ({ organizationId, roles: ['LEAD_COORDINATOR', 'COORDINATOR'] }),
};
