import { z } from 'zod';

/** How a change was approved: a tap on a nudge, a confirm card in chat, or a suggestion approved on its page. */
export const agentActionSources = ['NUDGE', 'CHAT', 'SUGGESTION'] as const;
/**
 * How it went. DONE: carried out. FAILED: tried and refused. NOT_RUN: approved, then withdrawn before anything
 * was sent (a nudge whose inputs had moved on, a card nobody used in time). UNKNOWN: sent, but the outcome was
 * never reported back.
 */
export const agentActionOutcomes = [
  'DONE',
  'FAILED',
  'NOT_RUN',
  'UNKNOWN',
] as const;

export const listAgentActionsQuerySchema = z.strictObject({
  eventId: z
    .uuid()
    .optional()
    .meta({ description: 'Only changes that belong to this event' }),
  general: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true')
    .meta({
      description:
        'Only changes that belong to no event. Not together with eventId',
    }),
  source: z.enum(agentActionSources).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

const eventRef = z.strictObject({ id: z.uuid(), title: z.string() });

export const agentActionSchema = z.strictObject({
  id: z.uuid().meta({
    description:
      'The approved action (NUDGE, CHAT) or the approved suggestion (SUGGESTION)',
  }),
  source: z.enum(agentActionSources),
  outcome: z.enum(agentActionOutcomes),
  title: z
    .string()
    .meta({ description: 'What was approved, as the approver saw it' }),
  fields: z.array(z.strictObject({ label: z.string(), value: z.string() })),
  event: eventRef
    .nullable()
    .meta({ description: 'The event it belongs to; null is General' }),
  approvedBy: z.strictObject({
    id: z.uuid(),
    displayName: z.string(),
    avatarUrl: z.string().nullable(),
  }),
  approvedAt: z.iso.datetime(),
  record: z
    .strictObject({
      kind: z.enum(['MISSION', 'REQUEST', 'APPEAL']),
      id: z.uuid(),
      eventId: z.uuid().nullable(),
    })
    .nullable()
    .meta({
      description:
        'The record it made or changed, when one is known for a change that was carried out',
    }),
});

export const listAgentActionsResponseSchema = z.strictObject({
  items: z
    .array(agentActionSchema)
    .meta({ description: 'Newest approval first' }),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
  groups: z
    .array(
      z.strictObject({ event: eventRef.nullable(), count: z.number().int() }),
    )
    .meta({
      description:
        'Every event with history (null: General) and how many changes it has, for the source asked for; the event filter does not narrow it',
    }),
});

export type ListAgentActionsQueryDto = z.output<
  typeof listAgentActionsQuerySchema
>;
export type AgentActionDto = z.infer<typeof agentActionSchema>;
export type ListAgentActionsResponseDto = z.infer<
  typeof listAgentActionsResponseSchema
>;
export type AgentActionSource = (typeof agentActionSources)[number];
export type AgentActionOutcome = (typeof agentActionOutcomes)[number];
