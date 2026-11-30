import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { PrismaService } from '../../../prisma/prisma.service.js';
import {
  type LiveEntry,
  type LiveMessage,
  type LiveResource,
  topic,
} from '../live.types.js';
import { eventOf } from '../../request/request-event.js';

/**
 * Which pages a committed action changes. Runs after the commit, so it reads what the action wrote. Only ids and
 * topics come out; the stream hub builds each viewer's payload.
 */
@Injectable()
export class LiveRouter {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  private get db() {
    return this.txHost.tx;
  }

  async route(entries: LiveEntry[]): Promise<LiveMessage[]> {
    const out = new Messages();
    for (const entry of entries) {
      if (entry.type === 'notification')
        out.add('notification', entry.notificationId, [
          topic.account(entry.recipientId),
        ]);
      else if (entry.type === 'unread')
        out.add('unread-count', entry.accountId, [
          topic.account(entry.accountId),
        ]);
      else await this.activity(entry, out);
    }
    return out.list();
  }

  private async activity(
    entry: Extract<LiveEntry, { type: 'activity' }>,
    out: Messages,
  ): Promise<void> {
    const { subjectType, subjectId, action } = entry;
    switch (subjectType) {
      case 'Donation':
        return this.donation(subjectId, out);
      case 'ProviderOrder':
        return this.providerOrder(subjectId, out);
      case 'AidRequest':
        return this.request(subjectId, out);
      case 'RequestItem': {
        const item = await this.db.requestItem.findUnique({
          where: { id: subjectId },
          select: { requestId: true },
        });
        return item ? this.request(item.requestId, out) : undefined;
      }
      case 'EventAssignment':
        return this.assignment(subjectId, out);
      case 'VolunteerAssignment':
        return this.volunteer(subjectId, out);
      case 'Commitment': {
        const mission = await this.db.mission.findUnique({
          where: { commitmentId: subjectId },
          select: { id: true },
        });
        return mission ? this.mission(mission.id, out) : undefined;
      }
      case 'EventParticipation':
        return this.participation(subjectId, out);
      case 'EventStockContribution': {
        const row = await this.db.eventStockContribution.findUnique({
          where: { id: subjectId },
          select: { participation: { select: { eventId: true } } },
        });
        return row ? this.event(row.participation.eventId, out) : undefined;
      }
      case 'Event':
        return this.event(subjectId, out);
      case 'Organization':
        out.add('organization-application', subjectId, [topic.admin]);
        return;
      case 'OrganizationMembership': {
        const membership = await this.db.organizationMembership.findUnique({
          where: { id: subjectId },
          select: { accountId: true },
        });
        if (membership)
          out.control({
            control: 'refresh-account',
            accountId: membership.accountId,
          });
        return;
      }
      case 'Account':
        if (action === 'ACCOUNT_SUSPENDED')
          out.control({ control: 'close-account', accountId: subjectId });
        return;
      default:
        // Inventory and account registration change no live page.
        return;
    }
  }

  // ── Per subject ──

  private async request(requestId: string, out: Messages): Promise<void> {
    const request = await this.db.aidRequest.findUnique({
      where: { id: requestId },
      select: {
        eventId: true,
        submittedById: true,
        requestingOrganizationId: true,
      },
    });
    if (!request) return;
    const topics = [topic.account(request.submittedById), topic.admin];
    if (request.eventId) topics.push(topic.event(request.eventId));
    if (request.requestingOrganizationId)
      topics.push(topic.organization(request.requestingOrganizationId));
    out.add('request', requestId, topics);
    // An appeal (no event) is public on its own page and the appeals list.
    if (request.eventId) await this.event(request.eventId, out);
    else out.add('public-appeal', requestId, [topic.publicEvents]);
  }

  private async event(eventId: string, out: Messages): Promise<void> {
    out.add('event', eventId, [topic.event(eventId), topic.admin]);
    out.add('admin-event', eventId, [topic.admin]);
    out.add('public-event', eventId, [topic.publicEvents]);
  }

  private async mission(missionId: string, out: Messages): Promise<void> {
    const mission = await this.db.mission.findUnique({
      where: { id: missionId },
      select: {
        commitment: {
          select: {
            item: {
              select: {
                request: {
                  select: { id: true, eventId: true, submittedById: true },
                },
              },
            },
          },
        },
      },
    });
    if (!mission) return;
    const { request } = mission.commitment.item;
    out.add('mission', missionId, [
      topic.event(eventOf(request.eventId)),
      topic.account(request.submittedById),
      topic.admin,
    ]);
    await this.request(request.id, out);
  }

  private async assignment(assignmentId: string, out: Messages): Promise<void> {
    const assignment = await this.db.eventAssignment.findUnique({
      where: { id: assignmentId },
      select: {
        item: {
          select: { requestId: true, request: { select: { eventId: true } } },
        },
        commitment: { select: { mission: { select: { id: true } } } },
      },
    });
    if (!assignment) return;
    out.add('assignment', assignmentId, [
      topic.event(eventOf(assignment.item.request.eventId)),
    ]);
    const missionId = assignment.commitment?.mission?.id;
    if (missionId) await this.mission(missionId, out);
    else await this.request(assignment.item.requestId, out);
  }

  private async volunteer(offerId: string, out: Messages): Promise<void> {
    const offer = await this.db.volunteerAssignment.findUnique({
      where: { id: offerId },
      select: { missionId: true, membership: { select: { accountId: true } } },
    });
    if (!offer) return;
    out.add('volunteer-assignment', offerId, [
      topic.account(offer.membership.accountId),
    ]);
    await this.mission(offer.missionId, out);
  }

  private async participation(
    participationId: string,
    out: Messages,
  ): Promise<void> {
    const participation = await this.db.eventParticipation.findUnique({
      where: { id: participationId },
      select: { eventId: true, organizationId: true },
    });
    if (!participation) return;
    out.add('participation', participationId, [
      topic.organization(participation.organizationId),
      topic.event(participation.eventId),
      topic.admin,
    ]);
    // Joining (or being invited) changes which event workspaces its members follow.
    out.control({
      control: 'refresh-organization',
      organizationId: participation.organizationId,
    });
    await this.event(participation.eventId, out);
  }

  private async donation(donationId: string, out: Messages): Promise<void> {
    const donation = await this.db.donation.findUnique({
      where: { id: donationId },
      select: {
        status: true,
        donorId: true,
        item: {
          select: {
            requestId: true,
            fundsRecipientWallet: {
              select: { accountId: true, organizationId: true },
            },
          },
        },
      },
    });
    if (!donation) return;
    out.add('wallet', donation.donorId, [topic.account(donation.donorId)]);
    this.wallet(donation.item.fundsRecipientWallet, out);
    if (donation.status === 'CONFIRMED')
      out.add('money-trail', `DONATION:${donationId}`, [topic.transparency]);
    await this.request(donation.item.requestId, out);
  }

  private async providerOrder(orderId: string, out: Messages): Promise<void> {
    const order = await this.db.providerOrder.findUnique({ where: { id: orderId }, select: { accountId: true, wallet: { select: { accountId: true, organizationId: true } } } });
    if (!order) return;
    const topics = [topic.account(order.accountId)];
    if (order.wallet.organizationId) topics.push(topic.organizationWallet(order.wallet.organizationId));
    out.add('provider-order', orderId, topics);
    this.wallet(order.wallet, out);
    // The hub sends nothing unless the order is on the public trail (a recipient's sent cash-out).
    out.add('money-trail', `CASH_OUT:${orderId}`, [topic.transparency]);
  }

  private wallet(
    wallet: { accountId: string | null; organizationId: string | null } | null,
    out: Messages,
  ): void {
    if (wallet?.accountId)
      out.add('wallet', wallet.accountId, [topic.account(wallet.accountId)]);
    if (wallet?.organizationId)
      out.add('organization-wallet', wallet.organizationId, [
        topic.organizationWallet(wallet.organizationId),
      ]);
  }
}

// One message per resource, its topics merged: an action that touches a request twice pushes it once.
class Messages {
  private readonly resources = new Map<
    string,
    { resource: LiveResource; id: string; topics: Set<string> }
  >();
  private readonly controls = new Map<string, LiveMessage>();

  add(resource: LiveResource, id: string, topics: string[]): void {
    const key = `${resource}:${id}`;
    const existing = this.resources.get(key) ?? {
      resource,
      id,
      topics: new Set<string>(),
    };
    for (const t of topics) existing.topics.add(t);
    this.resources.set(key, existing);
  }

  control(message: Extract<LiveMessage, { control: string }>): void {
    this.controls.set(JSON.stringify(message), message);
  }

  list(): LiveMessage[] {
    return [
      ...this.controls.values(),
      ...[...this.resources.values()].map((m) => ({
        resource: m.resource,
        id: m.id,
        topics: [...m.topics],
      })),
    ];
  }
}
