import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import {
  MembershipRole,
  MembershipStatus,
  ParticipationStatus,
  PlatformRole,
} from '../../../generated/prisma/enums.js';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import type { AuthenticatedSession } from '../../auth/session/session.types.js';
import { topic } from '../live.types.js';

const WALLET_ROLES: MembershipRole[] = [
  MembershipRole.ORG_ADMIN,
  MembershipRole.LEAD_COORDINATOR,
];

/**
 * Which topics a connection follows, worked out by the server from the viewer's account, never chosen by the
 * client. Topics only route messages: each payload is still built through the REST read's own permission check.
 */
@Injectable()
export class LiveTopics {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  async for(
    viewer: AuthenticatedSession | null,
  ): Promise<{ topics: Set<string>; organizationId: string | null }> {
    const topics = new Set([topic.publicEvents, topic.transparency]);
    if (!viewer) return { topics, organizationId: null };

    topics.add(topic.account(viewer.accountId));
    if (viewer.platformRole === PlatformRole.SYSTEM_ADMIN)
      topics.add(topic.admin);

    const membership = await this.txHost.tx.organizationMembership.findFirst({
      where: { accountId: viewer.accountId, status: MembershipStatus.ACTIVE },
      select: { organizationId: true, role: true },
    });
    if (!membership) return { topics, organizationId: null };

    topics.add(topic.organization(membership.organizationId));
    if (WALLET_ROLES.includes(membership.role))
      topics.add(topic.organizationWallet(membership.organizationId));
    // The event workspaces its organization is invited to or takes part in.
    const participations = await this.txHost.tx.eventParticipation.findMany({
      where: {
        organizationId: membership.organizationId,
        status: {
          in: [ParticipationStatus.PENDING, ParticipationStatus.ACTIVE],
        },
      },
      select: { eventId: true },
    });
    for (const { eventId } of participations) topics.add(topic.event(eventId));
    return { topics, organizationId: membership.organizationId };
  }
}
