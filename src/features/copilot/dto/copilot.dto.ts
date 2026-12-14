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

export type ThreadDto = z.infer<typeof threadSchema>;
export type MessageDto = z.infer<typeof messageSchema>;
export type TurnDto = z.output<typeof turnSchema>;
export type PageContextDto = z.output<typeof pageContextSchema>;
export type CreateThreadDto = z.output<typeof createThreadSchema>;
export type CreateActionDto = z.output<typeof createActionSchema>;
export type ActionResultDto = z.output<typeof actionResultSchema>;
export type ActionDto = z.infer<typeof actionSchema>;
