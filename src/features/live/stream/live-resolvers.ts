import { HttpException, Injectable } from '@nestjs/common';
import { MembershipRole, PlatformRole } from '../../../generated/prisma/enums.js';
import { MoneyTrailService } from '../../audit/money-trail/money-trail.service.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { EventParticipationService } from '../../event/event-participation.service.js';
import { EventService } from '../../event/event.service.js';
import { EventAssignmentService } from '../../mission/event-assignment/event-assignment.service.js';
import { MissionService } from '../../mission/mission.service.js';
import { VolunteerAssignmentService } from '../../mission/volunteer-assignment/volunteer-assignment.service.js';
import { NotificationService } from '../../notification/notification.service.js';
import { MembershipService } from '../../organization/membership/membership.service.js';
import { OrganizationService } from '../../organization/organization.service.js';
import { ProviderOrderService } from '../../payment/provider-order/provider-order.service.js';
import { PublicAppealService } from '../../request/public-appeal/public-appeal.service.js';
import { PublicEventService } from '../../request/public-event/public-event.service.js';
import { RequestService } from '../../request/request.service.js';
import { WalletService } from '../../wallet/wallet.service.js';
import type { LiveResource } from '../live.types.js';

type Viewer = AuthenticatedSession | null;

/**
 * Builds a live payload exactly as the matching REST read would for this viewer, through that read's own service,
 * so a push never shows more than a fetch would. null means the viewer may not see it, and nothing is sent.
 */
@Injectable()
export class LiveResolvers {
  constructor(
    private readonly notifications: NotificationService,
    private readonly wallets: WalletService,
    private readonly memberships: MembershipService,
    private readonly requests: RequestService,
    private readonly publicEvents: PublicEventService,
    private readonly publicAppeals: PublicAppealService,
    private readonly events: EventService,
    private readonly participations: EventParticipationService,
    private readonly missions: MissionService,
    private readonly assignments: EventAssignmentService,
    private readonly volunteers: VolunteerAssignmentService,
    private readonly moneyTrail: MoneyTrailService,
    private readonly organizations: OrganizationService,
    private readonly providerOrders: ProviderOrderService,
  ) {}

  async resolve(resource: LiveResource, id: string, viewer: Viewer): Promise<unknown> {
    try {
      return await this.build(resource, id, viewer);
    } catch (error) {
      // A 403 or 404 from the read means this viewer may not see it.
      if (error instanceof HttpException) return null;
      throw error;
    }
  }

  private async build(resource: LiveResource, id: string, viewer: Viewer): Promise<unknown> {
    // Signed out: public data only.
    if (resource === 'public-event') return this.publicEvents.getEvent(id);
    if (resource === 'public-appeal') return this.publicAppeals.getAppeal(id);
    if (resource === 'money-trail') return this.moneyTrail.entry(id);
    if (!viewer) return null;
    const admin = viewer.platformRole === PlatformRole.SYSTEM_ADMIN;

    switch (resource) {
      case 'notification':
        return this.notifications.get(viewer.accountId, id);
      case 'unread-count':
        return id === viewer.accountId ? this.notifications.unreadCount(id) : null;
      case 'wallet':
        return id === viewer.accountId ? this.wallets.getMine(id) : null;
      case 'organization-wallet': {
        // As the wallet route's @OrgRoles: the organization's ORG_ADMINs and LEAD_COORDINATORs, read now.
        const membership = await this.memberships.findActiveByAccountId(viewer.accountId);
        const allowed = membership?.organizationId === id && (membership.role === MembershipRole.ORG_ADMIN || membership.role === MembershipRole.LEAD_COORDINATOR);
        return allowed ? this.wallets.getOrganization(id) : null;
      }
      case 'provider-order':
        return this.providerOrders.getForViewer(viewer.accountId, id);
      case 'request':
        return this.requests.getRequest(viewer, id);
      case 'event':
        return this.events.getEventDetail(viewer, id);
      case 'mission':
        return this.missions.getMission(viewer, id);
      case 'assignment':
        return this.assignments.getForViewer(viewer, id);
      case 'participation':
        return this.participations.getForViewer(viewer, id);
      case 'volunteer-assignment':
        return this.volunteers.getMine(viewer, id);
      case 'organization-application':
        return admin ? this.organizations.getReviewRow(id) : null;
      case 'admin-event':
        return admin ? this.events.getAdminRow(id) : null;
    }
  }
}
