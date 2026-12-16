import { z } from 'zod';
import {
  CopilotMessageRole,
  PendingActionStatus,
} from '../../../generated/prisma/enums.js';

export const threadSchema = z.strictObject({
  id: z.uuid(),
  title: z.string(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const listThreadsResponseSchema = z.strictObject({
  items: z.array(threadSchema),
});

export const createThreadSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).optional(),
});

export const messageSchema = z.strictObject({
  id: z.uuid(),
  role: z.enum(CopilotMessageRole),
  content: z.string(),
  parts: z
    .array(z.record(z.string(), z.unknown()))
    .nullable()
    .meta({
      description: 'Cards shown with the message: actions, recommendations',
    }),
  createdAt: z.iso.datetime(),
});

export const listMessagesResponseSchema = z.strictObject({
  items: z.array(messageSchema),
});

/**
 * What the user is looking at when they send a turn (2026-12-14): the page and the records on it. A pointer for the
 * agent only: it still reads every record through the API as the user, so this never widens what it can see or do.
 */
const fieldNameSchema = z.string().trim().min(1).max(60);

export const pageContextSchema = z.strictObject({
  path: z
    .string()
    .max(300)
    .regex(/^\/[^?#]*$/, 'A page path without a query'),
  view: z
    .string()
    .trim()
    .max(300)
    .optional()
    .meta({
      description:
        'Where on the page, e.g. "Workdesk › Allocation › Water (bottle)"',
    }),
  entities: z
    .array(
      z.strictObject({
        kind: z.enum(['event', 'request', 'mission', 'organization', 'appeal']),
        id: z.uuid(),
        label: z.string().trim().max(200),
      }),
    )
    .max(10)
    .default([]),
  dialog: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .optional()
    .meta({ description: 'The dialog open on the page, e.g. "allocate"' }),
  form: z
    .strictObject({
      name: z.string().trim().min(1).max(60),
      fields: z.array(fieldNameSchema).max(40).default([]),
      filled: z.array(fieldNameSchema).max(40).default([]),
    })
    .optional()
    .meta({
      description:
        'The work form on screen: its field names and which are filled. Never their values',
    }),
});

/** A user turn: a new message, or the answer to a confirm card. */
export const turnSchema = z
  .strictObject({
    pageContext: pageContextSchema.optional(),
    message: z.string().trim().min(1).max(4000).optional(),
    action: z
      .strictObject({ id: z.uuid(), decision: z.enum(['confirm', 'cancel']) })
      .optional(),
    attachmentIds: z
      .array(z.uuid())
      .max(5)
      .optional()
      .meta({
        description: 'Images uploaded to this thread, sent with the message',
      }),
  })
  .refine((t) => !!t.message !== !!t.action, {
    message: 'Send either a message or an answer to a card',
  });

/** What a confirm card shows: built by the agent from validated arguments, rendered by the frontend as data. */
export const actionSummarySchema = z.strictObject({
  title: z.string().min(1).max(200),
  fields: z
    .array(
      z.strictObject({
        label: z.string().max(100),
        value: z.string().max(1000),
      }),
    )
    .max(30),
  warning: z.string().max(500).optional(),
});

export const createActionSchema = z.strictObject({
  tool: z.string().min(1).max(100),
  method: z.enum(['POST', 'PUT', 'PATCH', 'DELETE']),
  path: z
    .string()
    .min(1)
    .max(500)
    .regex(/^\/[^?#]*$/, 'An API path without a query'),
  body: z.record(z.string(), z.unknown()).nullish(),
  multipart: z.boolean().default(false),
  summary: actionSummarySchema,
  attachmentIds: z
    .array(z.uuid())
    .max(5)
    .optional()
    .meta({
      description:
        'Chat images the action uploads; the backend builds that upload itself',
    }),
  uploadField: z.enum(['file', 'photos']).optional(),
});

export const actionResultSchema = z.strictObject({
  status: z.enum(['EXECUTED', 'FAILED']),
});

export const actionSchema = z.strictObject({
  id: z.uuid(),
  threadId: z.uuid(),
  tool: z.string(),
  method: z.string(),
  path: z.string(),
  body: z.record(z.string(), z.unknown()).nullable(),
  summary: actionSummarySchema,
  status: z.enum(PendingActionStatus),
  attachmentIds: z.array(z.uuid()),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});

export const attachmentSchema = z.strictObject({
  id: z.uuid(),
  contentType: z.string(),
  byteSize: z.number().int(),
  createdAt: z.iso.datetime(),
});
export type AttachmentDto = z.infer<typeof attachmentSchema>;

// ── Proactive nudges (2026-12-16) ──
// The browser reports what the user is looking at; the agents service may answer with one small offer. Nothing a
// nudge proposes runs until the user accepts it, and its server steps stay in the backend until then.

/** What the browser reports: where the user is and what just happened. Field names only, never values. */
export const signalSchema = z
  .strictObject({
    trigger: z.enum(['view', 'dialog', 'form', 'live', 'done']),
    pageContext: pageContextSchema,
    live: z
      .strictObject({ resource: z.string().trim().min(1).max(60), id: z.uuid() })
      .optional()
      .meta({ description: 'The record a live update named; only with trigger "live"' }),
    doneKind: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .optional()
      .meta({ description: 'The nudge kind just completed; only with trigger "done"' }),
    muted: z
      .array(z.string().min(1).max(160))
      .max(50)
      .default([])
      .meta({ description: 'Nudge keys the user dismissed this session; never offered again' }),
  })
  .refine((s) => !s.live || s.trigger === 'live', {
    message: 'live goes only with the live trigger',
  })
  .refine((s) => !s.doneKind || s.trigger === 'done', {
    message: 'doneKind goes only with the done trigger',
  });

const nudgeKindSchema = z.string().regex(/^[a-z][a-z0-9-]{0,59}$/);
const nudgeFieldSchema = z.strictObject({
  label: z.string().max(40),
  value: z.string().max(200),
});
// What a nudge shows, the same from the agents service and to the browser.
const nudgeDisplay = {
  kind: nudgeKindSchema,
  key: z
    .string()
    .min(1)
    .max(160)
    .meta({ description: '"kind:subjectId"; what goes into muted when dismissed' }),
  ask: z.string().min(1).max(90),
  accept: z.string().min(1).max(20),
  fields: z.array(nudgeFieldSchema).max(8).default([]),
  warning: z.string().min(1).max(200).optional(),
};

const fillProposalSchema = z.strictObject({
  type: z.literal('fill'),
  form: z.string().min(1).max(60),
});
/** A same-site path: never "//host", a backslash or a scheme. */
const sameSitePathSchema = z
  .string()
  .max(300)
  .regex(/^\/(?![/\\])[^\s\\]*$/, 'A same-site path');

/** Carried out by the browser alone. */
const screenProposalSchema = z.strictObject({
  type: z.literal('screen'),
  action: z.discriminatedUnion('do', [
    z.strictObject({
      do: z.literal('navigate'),
      href: sameSitePathSchema,
    }),
    z.strictObject({
      do: z.literal('open-dialog'),
      dialog: z.string().min(1).max(80),
      params: z.record(z.string(), z.unknown()).default({}),
    }),
  ]),
});

/** One prepared write of a server nudge, as the agents service proposes it. Unknown keys are dropped. */
const agentNudgeActionSchema = z.object({
  tool: z.string().min(1).max(100),
  method: z.enum(['POST', 'PUT', 'PATCH', 'DELETE']),
  path: z
    .string()
    .min(1)
    .max(500)
    .regex(/^\/[^?#]*$/, 'An API path without a query'),
  body: z.record(z.string(), z.unknown()).nullish(),
  title: z.string().min(1).max(200),
  fields: z
    .array(z.object({ label: z.string().max(100), value: z.string().max(1000) }))
    .max(30)
    .default([]),
});

/** A nudge as the agents service answers it: the display part plus the full proposal, kept in the backend. */
export const agentNudgeSchema = z.object({
  ...nudgeDisplay,
  proposal: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('server'),
      actions: z.array(agentNudgeActionSchema).min(1).max(20),
      recheck: z.record(z.string(), z.unknown()).default({}),
    }),
    fillProposalSchema,
    screenProposalSchema,
  ]),
});
export const agentNudgeResponseSchema = z.object({
  nudge: agentNudgeSchema.nullable(),
});

/** A nudge as the browser sees it: a server proposal shows only how many steps it has. */
export const nudgeSchema = z.strictObject({
  id: z.uuid(),
  ...nudgeDisplay,
  proposal: z.discriminatedUnion('type', [
    z.strictObject({
      type: z.literal('server'),
      steps: z.number().int().min(1),
    }),
    fillProposalSchema,
    screenProposalSchema,
  ]),
});
export const signalResponseSchema = z.strictObject({
  nudge: nudgeSchema.nullable(),
});

/** The work form's current values may be at most this long in total, as JSON. */
export const NUDGE_FORM_VALUES_MAX = 4000;
const formValuesSchema = z.record(z.string(), z.unknown());

export const answerNudgeSchema = z.strictObject({
  decision: z.enum(['accept', 'decline']),
  form: z
    .strictObject({
      name: z.string().trim().min(1).max(60),
      values: formValuesSchema.refine(
        (values) => JSON.stringify(values).length <= NUDGE_FORM_VALUES_MAX,
        { message: `Form values are at most ${NUDGE_FORM_VALUES_MAX} characters` },
      ),
    })
    .optional()
    .meta({
      description:
        'Only when accepting a fill nudge: the current values of that work form',
    }),
});

/** What the agents service answers for a fill nudge. */
export const agentFillResponseSchema = z.object({
  values: formValuesSchema,
  note: z.string().min(1).max(300).optional(),
});

/** A link at the end of a server nudge's run; kept with the stored reply only when it is a same-site path. */
export const nudgeLinkSchema = z.object({
  label: z.string().min(1).max(100),
  href: sameSitePathSchema,
});

export type SignalDto = z.output<typeof signalSchema>;
export type AgentNudgeDto = z.output<typeof agentNudgeSchema>;
export type NudgeDto = z.infer<typeof nudgeSchema>;
export type AnswerNudgeDto = z.output<typeof answerNudgeSchema>;

export type ThreadDto = z.infer<typeof threadSchema>;
export type MessageDto = z.infer<typeof messageSchema>;
export type TurnDto = z.output<typeof turnSchema>;
export type PageContextDto = z.output<typeof pageContextSchema>;
export type CreateThreadDto = z.output<typeof createThreadSchema>;
export type CreateActionDto = z.output<typeof createActionSchema>;
export type ActionResultDto = z.output<typeof actionResultSchema>;
export type ActionDto = z.infer<typeof actionSchema>;
