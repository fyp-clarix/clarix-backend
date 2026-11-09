import { ConflictException, Injectable } from "@nestjs/common";
import type { OrgApplicationResponseDto } from "./dto/application-response.dto.js";
import { type OrgApplyDto } from "./dto/apply/apply-organization.dto.js";
import { OrganizationRepository, type ApplicationView } from "./organization.repository.js";
import { ActivityLogService } from "../activity-log/activity-log.service.js";
import { Transactional } from "@nestjs-cls/transactional";
import { Prisma } from "../../generated/prisma/client.js";
import { MembershipService } from "./membership/membership.service.js";

// Prisma returns Dates; the API sends ISO strings.
function toApplicationResponse(application: ApplicationView): OrgApplicationResponseDto {
  return {
    ...application,
    reviewedAt: application.reviewedAt?.toISOString() ?? null,
    createdAt: application.createdAt.toISOString(),
  };
}

@Injectable()
export class OrganizationService {
  constructor(
    private readonly repository: OrganizationRepository,
    private readonly activityLogService: ActivityLogService,
    private readonly membershipService: MembershipService,
  ) {}

  @Transactional()
  async apply(applicantId: string, { name, type, verificationEvidenceRef }: OrgApplyDto): Promise<OrgApplicationResponseDto> {
    if (await this.membershipService.findActiveByAccountId(applicantId)) {
      throw new ConflictException('You are already an active member of an organization');
    }

    let application: ApplicationView;

    try {
      application = await this.repository.create({
        applicantId,
        name,
        type,
        verificationEvidenceRef,
      });
    } catch (e) {
      // Organization_one_pending_per_applicant: the only unique index a new row can break.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('You already have a pending application');
      }
      throw e;
    }

    await this.activityLogService.record({
      action: 'ORGANIZATION_APPLIED',
      actorId: applicantId,
      subjectType: 'Organization',
      subjectId: application.id,
      safeAfter: {
        type: application.type,
        verificationStatus: 'PENDING',
      },
    });

    return toApplicationResponse(application);
  }
}
