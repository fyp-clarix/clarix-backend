import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { EventStatus, MissionStatus, type OrganizationType, ParticipationRole, ParticipationStatus, VerificationStatus } from "../../generated/prisma/enums.js";
import { PrismaService } from "../../prisma/prisma.service.js";

// The applicant's own view of an application.
export const applicationView = {
  id: true,
  name: true,
  type: true,
  verificationStatus: true,
  verificationEvidenceRef: true,
  reviewReason: true,
  reviewedAt: true,
  createdAt: true,
  sites: {
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, publicAddress: true, area: true, latitude: true, longitude: true },
  },
} satisfies Prisma.OrganizationSelect;

export type ApplicationView = Prisma.OrganizationGetPayload<{ select: typeof applicationView }>;

// Review queue: the application plus who applied. No phone.
export const reviewView = {
  ...applicationView,
  applicant: { select: { id: true, email: true, displayName: true } },
} satisfies Prisma.OrganizationSelect;

export type ReviewView = Prisma.OrganizationGetPayload<{ select: typeof reviewView }>;

// Public fields only.
export const publicView = {
  id: true,
  name: true,
  type: true,
  logoKey: true,
} satisfies Prisma.OrganizationSelect;

export type PublicView = Prisma.OrganizationGetPayload<{ select: typeof publicView }>;

type Page = { limit: number; offset: number };

/** The most organizations the directory reads at once; far above the demo. */
const MAX_DIRECTORY = 1000;

@Injectable()
export class OrganizationRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  // Starts PENDING, with its wallet and its declared sites in the same insert (2026-11-26, 2026-12-14). A second
  // PENDING row for the same applicant fails with P2002 (partial unique index Organization_one_pending_per_applicant).
  create(
    data: Pick<Prisma.OrganizationUncheckedCreateInput, "applicantId" | "name" | "type" | "verificationEvidenceRef">,
    wallet: Omit<Prisma.WalletCreateWithoutOrganizationInput, "account">,
    sites: Omit<Prisma.LocationCreateWithoutOrganizationInput, "id" | "createdAt">[],
  ) {
    return this.txHost.tx.organization.create({
      data: { ...data, wallet: { create: wallet }, sites: { create: sites } },
      select: applicationView,
    });
  }

  findLatestByApplicant(applicantId: string) {
    return this.txHost.tx.organization.findFirst({
      where: { applicantId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: applicationView,
    });
  }

  // What review needs before changing anything.
  findForReview(id: string) {
    return this.txHost.tx.organization.findUnique({
      where: { id },
      select: { id: true, applicantId: true, verificationStatus: true },
    });
  }

  async findManyForReview(
    where: Prisma.OrganizationWhereInput,
    page: Page,
  ): Promise<{ items: ReviewView[]; total: number }> {
    const [items, total] = await Promise.all([
      this.txHost.tx.organization.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: page.limit,
        skip: page.offset,
        select: reviewView,
      }),
      this.txHost.tx.organization.count({ where }),
    ]);

    return { items, total };
  }

  /** Every verified organization with its review time; the directory sorts and pages them in memory (demo scale). */
  findAllVerified(filter: { type?: OrganizationType; q?: string }) {
    return this.txHost.tx.organization.findMany({
      where: {
        verificationStatus: VerificationStatus.VERIFIED,
        type: filter.type,
        ...(filter.q ? { name: { contains: filter.q, mode: "insensitive" as const } } : {}),
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      take: MAX_DIRECTORY,
      select: { ...publicView, reviewedAt: true },
    });
  }

  /** Per organization: events led and joined, active events taken part in, and missions completed. One query each. */
  async directoryCounts() {
    const db = this.txHost.tx;
    const [roles, active, missions] = await Promise.all([
      db.eventParticipation.groupBy({ by: ["organizationId", "role"], where: { status: ParticipationStatus.ACTIVE }, _count: { _all: true } }),
      db.eventParticipation.groupBy({ by: ["organizationId"], where: { status: ParticipationStatus.ACTIVE, event: { status: EventStatus.ACTIVE } }, _count: { _all: true } }),
      db.commitment.groupBy({ by: ["contributorOrganizationId"], where: { mission: { status: MissionStatus.COMPLETED } }, _count: { _all: true } }),
    ]);
    const counts = new Map<string, { eventsLed: number; eventsJoined: number; activeEvents: number; missionsCompleted: number }>();
    const of = (id: string) => {
      const row = counts.get(id) ?? { eventsLed: 0, eventsJoined: 0, activeEvents: 0, missionsCompleted: 0 };
      counts.set(id, row);
      return row;
    };
    for (const row of roles) of(row.organizationId)[row.role === ParticipationRole.LEAD ? "eventsLed" : "eventsJoined"] += row._count._all;
    for (const row of active) of(row.organizationId).activeEvents = row._count._all;
    for (const row of missions) of(row.contributorOrganizationId).missionsCompleted = row._count._all;
    return counts;
  }

  // Conditional so concurrent reviews cannot both succeed.
  async reviewIfPending(
    id: string,
    verificationStatus: typeof VerificationStatus.VERIFIED | typeof VerificationStatus.REJECTED,
    reviewReason: string,
  ): Promise<boolean> {
    const { count } = await this.txHost.tx.organization.updateMany({
      where: { id, verificationStatus: VerificationStatus.PENDING },
      data: { verificationStatus, reviewReason, reviewedAt: new Date() },
    });

    return count === 1;
  }
}
