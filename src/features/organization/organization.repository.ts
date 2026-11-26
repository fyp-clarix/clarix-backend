import { TransactionHost } from "@nestjs-cls/transactional";
import { TransactionalAdapterPrisma } from "@nestjs-cls/transactional-adapter-prisma";
import { Injectable } from "@nestjs/common";
import { Prisma } from "../../generated/prisma/client.js";
import { VerificationStatus } from "../../generated/prisma/enums.js";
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

@Injectable()
export class OrganizationRepository {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  // Starts PENDING, with its wallet in the same insert (2026-11-26). A second PENDING row for the same
  // applicant fails with P2002 (partial unique index Organization_one_pending_per_applicant).
  create(
    data: Pick<Prisma.OrganizationUncheckedCreateInput, "applicantId" | "name" | "type" | "verificationEvidenceRef">,
    wallet: Omit<Prisma.WalletCreateWithoutOrganizationInput, "account">,
  ) {
    return this.txHost.tx.organization.create({
      data: { ...data, wallet: { create: wallet } },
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

  async findManyVerified(page: Page): Promise<{ items: PublicView[]; total: number }> {
    const where = { verificationStatus: VerificationStatus.VERIFIED } satisfies Prisma.OrganizationWhereInput;
    const [items, total] = await Promise.all([
      this.txHost.tx.organization.findMany({
        where,
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: page.limit,
        skip: page.offset,
        select: publicView,
      }),
      this.txHost.tx.organization.count({ where }),
    ]);

    return { items, total };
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
