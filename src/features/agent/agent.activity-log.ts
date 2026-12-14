import { z } from 'zod';
import { RecommendationType } from '../../generated/prisma/enums.js';

// Activity-log actions written by the agent feature (2026-12-01). Registered in activity-log.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums and common schemas.
// A person's decision on an agent's suggestion (FR-14). The reason is free text and stays in HumanDecision; what
// an approval executes is logged by the services it runs (for example ASSIGNMENT_PROPOSED).

const decided = (
  action: 'RECOMMENDATION_APPROVED' | 'RECOMMENDATION_REJECTED',
  status: 'APPROVED' | 'REJECTED',
) =>
  z.strictObject({
    action: z.literal(action),
    actorId: z.uuid(),
    subjectType: z.literal('AgentRecommendation'),
    subjectId: z.uuid(),
    correlationId: z.uuid().optional(),
    safeBefore: z.strictObject({ status: z.literal('PENDING') }),
    safeAfter: z.strictObject({
      type: z.enum(RecommendationType),
      status: z.literal(status),
    }),
  });

const score = z.number().min(0).max(100);
const overrideBase = {
  actorId: z.uuid(),
  subjectType: z.literal('AidRequest'),
  subjectId: z.uuid(),
  correlationId: z.uuid().optional(),
};

export const agentActivityLogActions = {
  RECOMMENDATION_APPROVED: decided('RECOMMENDATION_APPROVED', 'APPROVED'),
  RECOMMENDATION_REJECTED: decided('RECOMMENDATION_REJECTED', 'REJECTED'),
  // A person sets or clears a request's urgency in place of the agent's score; the reason stays on the assessment.
  URGENCY_OVERRIDDEN: z.strictObject({
    ...overrideBase,
    action: z.literal('URGENCY_OVERRIDDEN'),
    safeBefore: z.strictObject({ score, overrideScore: score.nullable() }),
    safeAfter: z.strictObject({ overrideScore: score }),
  }),
  URGENCY_OVERRIDE_CLEARED: z.strictObject({
    ...overrideBase,
    action: z.literal('URGENCY_OVERRIDE_CLEARED'),
    safeBefore: z.strictObject({ overrideScore: score }),
    safeAfter: z.strictObject({ overrideScore: z.null() }),
  }),
};
