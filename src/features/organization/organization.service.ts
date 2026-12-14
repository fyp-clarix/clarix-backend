import { ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { OrgApplicationResponseDto } from "./dto/application-response.dto.js";
import { type OrgApplyDto } from "./dto/apply/apply-organization.dto.js";
import type { OrgListPublicQueryDto } from "./dto/list-public/list-organizations.dto.js";
import type { OrgListPublicResponseDto } from "./dto/list-public/list-organizations-response.dto.js";
import { OrganizationRepository, type ApplicationView } from "./organization.repository.js";
import { DomainEventService } from "../domain-event/domain-event.service.js";
import { NoticeContext } from "../notification/notice-context.js";
import { recipients } from "../notification/recipients.js";
import { Transactional } from "@nestjs-cls/transactional";
import { Prisma, VerificationStatus } from "../../generated/prisma/client.js";
import { MembershipService } from "./membership/membership.service.js";
import { StorageService } from "../storage/storage.service.js";
import { WalletService } from "../wallet/wallet.service.js";
import type { OrgListApplicationsQueryDto } from "./dto/list-applications/list-applications.dto.js";
import type { OrgListApplicationsResponseDto } from "./dto/list-applications/list-applications-response.dto.js";

// Prisma returns Dates and Decimal coordinates; the API sends ISO strings and plain numbers.
function toSites(sites: ApplicationView["sites"]) {
  return sites.map((site) => ({ ...site, latitude: site.latitude.toNumber(), longitude: site.longitude.toNumber() }));
}

function toApplicationResponse(application: ApplicationView): OrgApplicationResponseDto {
  return {
    ...application,
    reviewedAt: application.reviewedAt?.toISOString() ?? null,
    createdAt: application.createdAt.toISOString(),
    sites: toSites(application.sites),
  };
}

@Injectable()
export class OrganizationService {
  constructor(
    private readonly repository: OrganizationRepository,
    private readonly domainEvents: DomainEventService,
    private readonly membershipService: MembershipService,
    private readonly storage: StorageService,
    private readonly walletService: WalletService,
    private readonly notices: NoticeContext,
  ) {}

  @Transactional()
  async apply(applicantId: string, { name, type, verificationEvidenceRef, sites }: OrgApplyDto): Promise<OrgApplicationResponseDto> {
    if (await this.membershipService.findActiveByAccountId(applicantId)) {
      throw new ConflictException('You are already an active member of an organization');
    }

    let application: ApplicationView;
    // Every organization has its own custodied wallet from the start, to receive donations (2026-11-26).
    const wallet = this.walletService.toStoredWallet(this.walletService.generateWallet());

    try {
      application = await this.repository.create(
        { applicantId, name, type, verificationEvidenceRef },
        wallet,
        sites.map((site) => ({ ...site, area: site.area ?? null, sourceRef: "Declared by the organization when applying" })),
      );
    } catch (e) {
      // Organization_one_pending_per_applicant: the only unique index a new row can break.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('You already have a pending application');
      }
      throw e;
    }

    await this.domainEvents.emit({
      log: {
        action: 'ORGANIZATION_APPLIED',
        actorId: applicantId,
        subjectType: 'Organization',
        subjectId: application.id,
        safeAfter: {
          type: application.type,
          verificationStatus: 'PENDING',
        },
      },
      notify: [{ type: 'ORGANIZATION_APPLIED', to: [recipients.systemAdmins], subjectType: 'Organization', subjectId: application.id, params: { organizationName: name } }],
    });

    return toApplicationResponse(application);
  }

  // The applicant's latest application, including a rejected one and its reason.
  async getMyApplication(applicantId: string): Promise<OrgApplicationResponseDto> {
    const application = await this.repository.findLatestByApplicant(applicantId);
    if (!application) throw new NotFoundException('You have no organization application');

    return toApplicationResponse(application);
  }

  // The public directory (2026-12-01): verified organizations with their public counts, sorted and paged.
  async listVerified(query: OrgListPublicQueryDto): Promise<OrgListPublicResponseDto> {
    const [orgs, counts, everyone] = await Promise.all([
      this.repository.findAllVerified({ type: query.type, q: query.q || undefined }),
      this.repository.directoryCounts(),
      this.repository.findAllVerified({}),
    ]);
    const none = { eventsLed: 0, eventsJoined: 0, activeEvents: 0, missionsCompleted: 0 };
    const rows = orgs.map(({ logoKey, reviewedAt, ...org }) => ({
      ...org,
      logoUrl: this.storage.mediaUrl(logoKey),
      verifiedAt: reviewedAt?.toISOString() ?? null,
      ...(counts.get(org.id) ?? none),
    }));
    if (query.sort === "ACTIVE") rows.sort((a, b) => b.activeEvents - a.activeEvents || b.missionsCompleted - a.missionsCompleted || a.name.localeCompare(b.name));
    if (query.sort === "NEWEST") rows.sort((a, b) => (b.verifiedAt ?? "").localeCompare(a.verifiedAt ?? ""));

    const totals = { verified: everyone.length, activeNow: 0, missionsCompleted: 0 };
    for (const org of everyone) {
      const row = counts.get(org.id);
      if (row?.activeEvents) totals.activeNow++;
      totals.missionsCompleted += row?.missionsCompleted ?? 0;
    }
    return { items: rows.slice(query.offset, query.offset + query.limit), total: rows.length, limit: query.limit, offset: query.offset, totals };
  }

  async listForReview(query: OrgListApplicationsQueryDto): Promise<OrgListApplicationsResponseDto> {
    const { items, total } = await this.repository.findManyForReview({ verificationStatus: query.status ?? VerificationStatus.PENDING }, query);

    return {
      items: items.map(toReviewRow),
      total,
      limit: query.limit,
      offset: query.offset,
    };
  }

  /** One application as the review queue shows it, for a live push. */
  async getReviewRow(orgId: string): Promise<OrgListApplicationsResponseDto['items'][number] | null> {
    const { items } = await this.repository.findManyForReview({ id: orgId }, { limit: 1, offset: 0 });
    return items[0] ? toReviewRow(items[0]) : null;
  }

  // PENDING → VERIFIED, and the applicant becomes ORG_ADMIN; status, membership and both log rows commit together.
  @Transactional()
  async approve(actorId: string, orgId: string, reason: string): Promise<void> {
    const application = await this.markReviewed(orgId, VerificationStatus.VERIFIED, reason);

    let membership: { id: string };
    try {
      membership = await this.membershipService.createOrgAdmin(orgId, application.applicantId);
    } catch (e) {
      // OrganizationMembership_one_active_per_account: the applicant joined another organization meanwhile.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('The applicant already belongs to another organization');
      }
      throw e;
    }

    // One id ties the approval to the membership it created.
    const correlationId = randomUUID();

    await this.domainEvents.emit({
      log: {
        action: 'ORGANIZATION_APPROVED',
        actorId,
        subjectType: 'Organization',
        subjectId: orgId,
        correlationId,
        reason,
        safeBefore: { verificationStatus: 'PENDING' },
        safeAfter: { verificationStatus: 'VERIFIED' },
      },
      // The applicant, now its ORG_ADMIN; the membership row below is not announced separately.
      notify: [await this.toApplicant('ORGANIZATION_APPROVED', orgId)],
    });

    await this.domainEvents.emit({
      log: {
        action: 'MEMBERSHIP_ADDED',
        actorId,
        subjectType: 'OrganizationMembership',
        subjectId: membership.id,
        correlationId,
        safeAfter: {
          organizationId: orgId,
          accountId: application.applicantId,
          role: 'ORG_ADMIN',
          status: 'ACTIVE',
        },
      },
    });
  }

  // PENDING → REJECTED; status and log commit together. The applicant may apply again.
  @Transactional()
  async reject(actorId: string, orgId: string, reason: string): Promise<void> {
    await this.markReviewed(orgId, VerificationStatus.REJECTED, reason);

    await this.domainEvents.emit({
      log: {
        action: 'ORGANIZATION_REJECTED',
        actorId,
        subjectType: 'Organization',
        subjectId: orgId,
        reason,
        safeBefore: { verificationStatus: 'PENDING' },
        safeAfter: { verificationStatus: 'REJECTED' },
      },
      notify: [await this.toApplicant('ORGANIZATION_REJECTED', orgId)],
    });
  }

  // The reason stays on the application page: a notification never carries free text.
  private async toApplicant(type: 'ORGANIZATION_APPROVED' | 'ORGANIZATION_REJECTED', orgId: string) {
    const org = await this.notices.organization(orgId);
    return { type, to: [recipients.account(org.applicantId)], subjectType: 'Organization' as const, subjectId: orgId, params: { organizationName: org.name } };
  }

  // Shared first step of approve and reject: 404 if missing, 409 unless still PENDING.
  // The conditional update means two concurrent reviews cannot both succeed.
  private async markReviewed(
    orgId: string,
    status: typeof VerificationStatus.VERIFIED | typeof VerificationStatus.REJECTED,
    reason: string,
  ) {
    const application = await this.repository.findForReview(orgId);
    if (!application) throw new NotFoundException('Organization application not found');

    if (!(await this.repository.reviewIfPending(orgId, status, reason))) {
      throw new ConflictException('Only a PENDING application can be reviewed');
    }

    return application;
  }
}

function toReviewRow<T extends { reviewedAt: Date | null; createdAt: Date; sites: ApplicationView["sites"] }>(item: T) {
  return { ...item, reviewedAt: item.reviewedAt?.toISOString() ?? null, createdAt: item.createdAt.toISOString(), sites: toSites(item.sites) };
}
