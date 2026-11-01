import { z } from 'zod';
import { PlatformRole } from '../../generated/prisma/enums.js';

// Add each new action with its subject and an explicit allowlist of safe fields.
export const activityLogActions = {
  ACCOUNT_REGISTERED: z
    .strictObject({
      action: z.literal('ACCOUNT_REGISTERED'),
      actorId: z.uuid(),
      subjectType: z.literal('Account'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeAfter: z.strictObject({
        platformRole: z.enum(PlatformRole),
        status: z.literal('ACTIVE'),
      }),
    })
    .refine((input) => input.actorId === input.subjectId, {
      message:
        'Registration must identify the newly registered account as actor',
      path: ['actorId'],
    }),
  ACCOUNT_SUSPENDED: z
    .strictObject({
      action: z.literal('ACCOUNT_SUSPENDED'),
      actorId: z.uuid(),
      subjectType: z.literal('Account'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ status: z.literal('ACTIVE') }),
      safeAfter: z.strictObject({ status: z.literal('SUSPENDED') }),
    })
    .refine((input) => input.actorId !== input.subjectId, {
      message: 'An administrator cannot suspend their own account',
      path: ['actorId'],
    }),
  ACCOUNT_REACTIVATED: z
    .strictObject({
      action: z.literal('ACCOUNT_REACTIVATED'),
      actorId: z.uuid(),
      subjectType: z.literal('Account'),
      subjectId: z.uuid(),
      correlationId: z.uuid().optional(),
      safeBefore: z.strictObject({ status: z.literal('SUSPENDED') }),
      safeAfter: z.strictObject({ status: z.literal('ACTIVE') }),
    })
    .refine((input) => input.actorId !== input.subjectId, {
      message: 'An administrator cannot reactivate their own account',
      path: ['actorId'],
    }),
} as const;

export const recordActivityLogSchema = z.discriminatedUnion('action', [
  activityLogActions.ACCOUNT_REGISTERED,
  activityLogActions.ACCOUNT_SUSPENDED,
  activityLogActions.ACCOUNT_REACTIVATED,
]);

export const activityLogPageSchema = z.strictObject({
  limit: z.number().int().min(1).max(100).default(50),
  offset: z.number().int().min(0).default(0),
});

export type RecordActivityLogInput = z.infer<typeof recordActivityLogSchema>;
export type ActivityLogPageInput = z.input<typeof activityLogPageSchema>;
export type ActivityLogPage = z.output<typeof activityLogPageSchema>;
