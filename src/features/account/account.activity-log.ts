import { z } from 'zod';
import { PlatformRole } from '../../generated/prisma/enums.js';

// Activity-log actions whose subject is an Account (written by auth and admin). Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
export const accountActivityLogActions = {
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
