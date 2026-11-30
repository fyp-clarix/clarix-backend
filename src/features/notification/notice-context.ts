import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { ParticipationRole, ParticipationStatus, VolunteerAssignmentStatus } from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

// A notification shows names, not ids, so features read them here when they emit. Read inside the action's
// transaction, so the names are the ones the action just saw. Only display values and the ids recipients are
// worked out from; nothing here is personal beyond a member's display name, shown within their organization.

const LEAD = { where: { role: ParticipationRole.LEAD, status: ParticipationStatus.ACTIVE }, select: { organizationId: true }, take: 1 } as const;

const itemSelect = {
  id: true,
  description: true,
  unit: true,
  request: {
    select: {
      id: true,
      title: true,
      submittedById: true,
      requestingOrganizationId: true,
      event: { select: { id: true, title: true, participations: LEAD } },
    },
  },
} satisfies Prisma.RequestItemSelect;

type ItemRow = Prisma.RequestItemGetPayload<{ select: typeof itemSelect }>;

/** A request item with what is said about it and who hears about it. */
export type ItemNotice = {
  itemId: string;
  itemDescription: string;
  unit: string;
  requestId: string;
  requestTitle: string;
  requester: { submittedById: string; requestingOrganizationId: string | null };
  // null for an appeal (no event, no lead).
  eventId: string | null;
  eventTitle: string | null;
  leadOrganizationId: string | null;
};

/** An item's description cut to what a notification shows. */
export const shortText = (value: string): string => (value.length <= 200 ? value : `${value.slice(0, 199)}…`);

const quantity = (value: { toString(): string }) => value.toString();

@Injectable()
export class NoticeContext {
  constructor(private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>) {}

  async item(itemId: string): Promise<ItemNotice> {
    return toItem(await this.txHost.tx.requestItem.findUniqueOrThrow({ where: { id: itemId }, select: itemSelect }));
  }

  /** A request and its event, for notices about the request as a whole. */
  async request(requestId: string) {
    const request = await this.txHost.tx.aidRequest.findUniqueOrThrow({
      where: { id: requestId },
      select: { id: true, title: true, submittedById: true, requestingOrganizationId: true, event: { select: { id: true, title: true, participations: LEAD } } },
    });
    return {
      requestId: request.id,
      requestTitle: request.title,
      requester: { submittedById: request.submittedById, requestingOrganizationId: request.requestingOrganizationId },
      // An appeal has no event and no lead.
      eventId: request.event?.id ?? null,
      eventTitle: request.event?.title ?? null,
      leadOrganizationId: request.event?.participations[0]?.organizationId ?? null,
    };
  }

  /** A mission's portion: its item, the contributing organization, and the volunteers who accepted it. */
  async mission(missionId: string) {
    const mission = await this.txHost.tx.mission.findUniqueOrThrow({
      where: { id: missionId },
      select: {
        id: true,
        commitment: { select: { acceptedQuantity: true, contributorOrganization: { select: { id: true, name: true } }, item: { select: itemSelect } } },
        volunteerAssignments: { where: { status: VolunteerAssignmentStatus.ACCEPTED }, select: { membership: { select: { accountId: true } } } },
      },
    });
    const { commitment } = mission;
    return {
      ...toItem(commitment.item),
      missionId: mission.id,
      quantity: quantity(commitment.acceptedQuantity),
      contributorOrganizationId: commitment.contributorOrganization.id,
      contributorName: commitment.contributorOrganization.name,
      volunteerAccountIds: mission.volunteerAssignments.map((v) => v.membership.accountId),
    };
  }

  /** A proposal of one organization's event stock for an item. */
  async assignment(assignmentId: string) {
    const assignment = await this.txHost.tx.eventAssignment.findUniqueOrThrow({
      where: { id: assignmentId },
      select: {
        quantity: true,
        commitment: { select: { mission: { select: { id: true } } } },
        item: { select: itemSelect },
        stockContribution: { select: { inventory: { select: { name: true } }, participation: { select: { organization: { select: { id: true, name: true } } } } } },
      },
    });
    const owner = assignment.stockContribution.participation.organization;
    return {
      ...toItem(assignment.item),
      quantity: quantity(assignment.quantity),
      stockName: assignment.stockContribution.inventory.name,
      ownerOrganizationId: owner.id,
      ownerName: owner.name,
      missionId: assignment.commitment?.mission?.id ?? null,
    };
  }

  /** A volunteer offer: the volunteer, their organization (the contributor) and the mission. */
  async volunteerOffer(offerId: string) {
    const offer = await this.txHost.tx.volunteerAssignment.findUniqueOrThrow({
      where: { id: offerId },
      select: { missionId: true, membership: { select: { accountId: true, account: { select: { displayName: true } } } } },
    });
    return { ...(await this.mission(offer.missionId)), volunteerAccountId: offer.membership.accountId, volunteerName: offer.membership.account.displayName };
  }

  /** An event invitation or participation, with the event's lead. */
  async participation(participationId: string) {
    const participation = await this.txHost.tx.eventParticipation.findUniqueOrThrow({
      where: { id: participationId },
      select: { role: true, organization: { select: { id: true, name: true } }, event: { select: { id: true, title: true, participations: LEAD } } },
    });
    return {
      role: participation.role,
      organizationId: participation.organization.id,
      organizationName: participation.organization.name,
      eventId: participation.event.id,
      eventTitle: participation.event.title,
      leadOrganizationId: participation.event.participations[0]?.organizationId ?? null,
    };
  }

  /** A membership: the member, their name and their organization. */
  async membership(membershipId: string) {
    const membership = await this.txHost.tx.organizationMembership.findUniqueOrThrow({
      where: { id: membershipId },
      select: { accountId: true, role: true, account: { select: { displayName: true } }, organization: { select: { id: true, name: true } } },
    });
    return {
      accountId: membership.accountId,
      memberName: membership.account.displayName,
      role: membership.role,
      organizationId: membership.organization.id,
      organizationName: membership.organization.name,
    };
  }

  async organization(organizationId: string) {
    return this.txHost.tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { id: true, name: true, applicantId: true } });
  }

  async displayName(accountId: string): Promise<string> {
    return (await this.txHost.tx.account.findUniqueOrThrow({ where: { id: accountId }, select: { displayName: true } })).displayName;
  }
}

function toItem(item: ItemRow): ItemNotice {
  const { request } = item;
  return {
    itemId: item.id,
    itemDescription: shortText(item.description),
    unit: item.unit,
    requestId: request.id,
    requestTitle: request.title,
    requester: { submittedById: request.submittedById, requestingOrganizationId: request.requestingOrganizationId },
    eventId: request.event?.id ?? null,
    eventTitle: request.event?.title ?? null,
    leadOrganizationId: request.event?.participations[0]?.organizationId ?? null,
  };
}
