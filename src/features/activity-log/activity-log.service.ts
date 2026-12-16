import { Injectable } from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import { z } from 'zod';
import { ActivityLogRepository } from './activity-log.repository.js';
import {
  ACTIVITY_CORRELATION_ID,
  activityLogPageSchema,
  recordActivityLogSchema,
  type ActivityLogPageInput,
  type RecordActivityLogInput,
} from './activity-log.types.js';

@Injectable()
export class ActivityLogService {
  constructor(
    private readonly repository: ActivityLogRepository,
    private readonly cls: ClsService,
  ) {}

  // Use the caller's CLS transaction; a log failure must fail the whole workflow.
  record(input: RecordActivityLogInput) {
    // A write the copilot made for the user is logged under the PendingAction the user approved.
    const correlationId = this.cls.isActive()
      ? this.cls.get<string | undefined>(ACTIVITY_CORRELATION_ID)
      : undefined;
    const data = recordActivityLogSchema.parse(
      correlationId ? { ...input, correlationId } : input,
    );
    return this.repository.create(data);
  }

  findById(id: string) {
    return this.repository.findById(z.uuid().parse(id));
  }

  findBySubject(
    subjectType: string,
    subjectId: string,
    page: ActivityLogPageInput = {},
  ) {
    const subject = z
      .strictObject({
        subjectType: z.string().trim().min(1).max(50),
        subjectId: z.uuid(),
      })
      .parse({ subjectType, subjectId });

    return this.repository.findMany(subject, activityLogPageSchema.parse(page));
  }

  findByActor(actorId: string, page: ActivityLogPageInput = {}) {
    return this.repository.findMany(
      { actorId: z.uuid().parse(actorId) },
      activityLogPageSchema.parse(page),
    );
  }

  findByCorrelationId(correlationId: string, page: ActivityLogPageInput = {}) {
    return this.repository.findMany(
      { correlationId: z.uuid().parse(correlationId) },
      activityLogPageSchema.parse(page),
    );
  }
}
