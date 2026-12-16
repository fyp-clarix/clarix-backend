import { Transactional } from '@nestjs-cls/transactional';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Env } from '../../config/env.schema.js';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  CopilotMessageRole,
  PendingActionStatus,
} from '../../generated/prisma/enums.js';
import { AgentsClient } from '../agent/client/agents.client.js';
import { bodyHash } from '../auth/delegation/copilot-action-gate.js';
import { DelegationService } from '../auth/delegation/delegation.service.js';
import type {
  AuthenticatedSession,
  RequestDelegation,
} from '../auth/session/session.types.js';
import {
  COPILOT_ACTION_HEADER,
  COPILOT_EXECUTOR_HEADER,
} from '../auth/guards/session.guard.js';
import { ProofStorageService } from '../storage/proof-storage.service.js';
import { HttpAdapterHost } from '@nestjs/core';
import {
  attachmentRoute,
  isCopilotWritable,
  isNudgeWritable,
} from './copilot-routes.js';
import {
  type ActionView,
  CopilotRepository,
  type MessageView,
  type ThreadView,
} from './copilot.repository.js';
import {
  type ActionDto,
  type ActionResultDto,
  agentFillResponseSchema,
  agentNudgeResponseSchema,
  agentNudgeSchema,
  type AgentNudgeDto,
  type AnswerNudgeDto,
  type AttachmentDto,
  type CreateActionDto,
  type MessageDto,
  type NudgeDto,
  type PageContextDto,
  pageContextSchema,
  type SignalDto,
  type ThreadDto,
  type TurnDto,
} from './dto/copilot.dto.js';
import { NudgeStore } from './nudge.store.js';

/** How long a confirm card stays answerable. */
const ACTION_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TITLE = 'New conversation';
/** Each account's thread for the nudges it accepted; found by this title, so no schema change (2026-12-16). */
export const NUDGE_THREAD_TITLE = 'Sirius · on the go';

const NUDGE_TIMEOUT_MS = 4000;
const NUDGE_FILL_TIMEOUT_MS = 30 * 1000;
const NUDGE_EXECUTE_TIMEOUT_MS = 5 * 60 * 1000;

/** An offered nudge as Redis keeps it until the user answers: the agent's full proposal and the page it was for. */
const storedNudgeSchema = z.object({
  nudge: agentNudgeSchema,
  pageContext: pageContextSchema,
});
export type StoredNudge = z.output<typeof storedNudgeSchema>;

/** A server nudge the user accepted: its confirmed actions and the agents service's stream as it runs them. */
export type NudgeRun = {
  threadId: string;
  actionIds: string[];
  kind: string;
  stream: AsyncIterable<Uint8Array>;
};

/** What the backend sends the agents service for one turn. */
export type AgentTurn = {
  threadId: string;
  accountId: string;
  platformRole: string;
  message: string | null;
  action: { id: string; decision: 'confirm' | 'cancel' } | null;
  /** The page the user is on, as the frontend described it; a hint for the agent, never an authority. */
  pageContext: PageContextDto | null;
  /** Lets the agents service call the API as this user for this thread, for a few minutes. */
  delegatedToken: string;
};

/**
 * The copilot's conversations and the actions it prepares (2026-12-01). The backend owns the history and the
 * cards; the agents service does the reasoning and calls the API as the user with a delegated token, writing
 * only what the user confirmed.
 */
@Injectable()
export class CopilotService {
  private readonly logger = new Logger(CopilotService.name);
  private readonly agentsUrl: string | undefined;
  private readonly serviceToken: string | undefined;

  constructor(
    private readonly repository: CopilotRepository,
    private readonly delegation: DelegationService,
    private readonly files: ProofStorageService,
    private readonly http: HttpAdapterHost,
    private readonly agents: AgentsClient,
    private readonly nudges: NudgeStore,
    config: ConfigService<Env, true>,
  ) {
    this.agentsUrl = config.get('AGENTS_URL', { infer: true });
    this.serviceToken = config.get('AGENT_SERVICE_TOKEN', { infer: true });
  }

  async listThreads(auth: AuthenticatedSession): Promise<ThreadDto[]> {
    return (await this.repository.listThreads(auth.accountId)).map(toThread);
  }

  async createThread(
    auth: AuthenticatedSession,
    title?: string,
  ): Promise<ThreadDto> {
    return toThread(await this.repository.createThread(auth.accountId, title));
  }

  async listMessages(
    auth: AuthenticatedSession,
    threadId: string,
  ): Promise<MessageDto[]> {
    await this.ownThread(auth, threadId);
    return (await this.repository.listMessages(threadId)).map(toMessage);
  }

  async getAction(auth: AuthenticatedSession, id: string): Promise<ActionDto> {
    const action = await this.repository.findAction(id);
    if (!action || action.accountId !== auth.accountId)
      throw new NotFoundException('Action not found');
    return toAction(action);
  }

  /** An image the user attaches in the thread: metadata stripped and kept private (the proof bucket's processing). */
  async attach(
    auth: AuthenticatedSession,
    threadId: string,
    upload: Buffer,
  ): Promise<AttachmentDto> {
    await this.ownThread(auth, threadId);
    const stored = await this.files.store(upload);
    const row = await this.repository.createAttachment({
      threadId,
      accountId: auth.accountId,
      objectRef: stored.privateObjectRef,
      contentType: stored.contentType,
      byteSize: stored.byteSize,
      sha256: stored.sha256,
    });
    return {
      id: row.id,
      contentType: row.contentType,
      byteSize: row.byteSize,
      createdAt: row.createdAt.toISOString(),
    };
  }

  /** The image itself, for its owner only. */
  async openAttachment(auth: AuthenticatedSession, id: string) {
    const row = await this.repository.findAttachment(id);
    if (!row || row.accountId !== auth.accountId)
      throw new NotFoundException('Attachment not found');
    const file = await this.files.open(row.objectRef);
    if (!file) throw new NotFoundException('Attachment not found');
    return file;
  }

  /**
   * Records the user's side of a turn (their message, or their answer to a card) and returns what to send the
   * agents service. Answering a card is the only way an action becomes CONFIRMED.
   */
  async startTurn(
    auth: AuthenticatedSession,
    threadId: string,
    dto: TurnDto,
  ): Promise<{ url: string; serviceToken: string; turn: AgentTurn }> {
    if (!this.agentsUrl || !this.serviceToken || !this.delegation.enabled)
      throw new ServiceUnavailableException(
        'The copilot is not available right now',
      );
    const thread = await this.ownThread(auth, threadId);

    if (dto.action) {
      const decided = await this.repository.decide(
        dto.action.id,
        threadId,
        auth.accountId,
        dto.action.decision === 'confirm' ? 'CONFIRMED' : 'CANCELLED',
      );
      if (!decided)
        throw new ConflictException(
          'This card was already answered or has expired',
        );
      await this.repository.addMessage(
        threadId,
        CopilotMessageRole.USER,
        dto.action.decision === 'confirm' ? 'Confirmed' : 'Cancelled',
        [
          {
            type: 'action-answer',
            actionId: dto.action.id,
            decision: dto.action.decision,
          },
        ],
      );
    } else {
      const ids = dto.attachmentIds ?? [];
      const found = await this.repository.threadAttachments(
        threadId,
        auth.accountId,
        ids,
      );
      if (found.length !== ids.length)
        throw new BadRequestException(
          'Attach images uploaded to this conversation',
        );
      await this.repository.addMessage(
        threadId,
        CopilotMessageRole.USER,
        dto.message!,
        ids.length
          ? ids.map((attachmentId) => ({ type: 'attachment', attachmentId }))
          : undefined,
      );
      if (thread.title === DEFAULT_TITLE)
        await this.repository.renameThread(threadId, titleFrom(dto.message!));
    }
    await this.repository.touchThread(threadId);

    return {
      url: `${this.agentsUrl.replace(/\/$/, '')}/v1/turns`,
      serviceToken: this.serviceToken,
      turn: {
        threadId,
        accountId: auth.accountId,
        platformRole: auth.platformRole,
        message: dto.message ?? null,
        action: dto.action ?? null,
        pageContext: dto.pageContext ?? null,
        delegatedToken: this.delegation.mint({
          sessionId: auth.sessionId,
          accountId: auth.accountId,
          threadId,
        }),
      },
    };
  }

  /** The agent's finished reply, stored once the stream ends. */
  async finishTurn(
    threadId: string,
    content: string,
    parts: unknown[] | null,
  ): Promise<void> {
    await this.repository.addMessage(
      threadId,
      CopilotMessageRole.ASSISTANT,
      content,
      (parts ?? undefined) as Prisma.InputJsonValue | undefined,
    );
  }

  /** The copilot prepares a write for a confirm card. Only allow-listed routes, only in its own thread. */
  async createAction(
    auth: AuthenticatedSession,
    delegation: RequestDelegation,
    threadId: string,
    dto: CreateActionDto,
  ): Promise<ActionDto> {
    if (threadId !== delegation.threadId)
      throw new NotFoundException('Thread not found');
    if (!isCopilotWritable(dto.method, dto.path))
      throw new BadRequestException('The copilot cannot make this change');
    const attachmentIds = dto.attachmentIds ?? [];
    if (attachmentIds.length) {
      // Only an upload route, with the number of files it takes, and only images the user attached here.
      const upload = attachmentRoute(dto.method, dto.path);
      if (
        !upload ||
        upload.field !== dto.uploadField ||
        attachmentIds.length > upload.maxFiles
      ) {
        throw new BadRequestException(
          'These attachments cannot be used for this change',
        );
      }
      const found = await this.repository.threadAttachments(
        threadId,
        auth.accountId,
        attachmentIds,
      );
      if (found.length !== attachmentIds.length)
        throw new BadRequestException(
          'Use images the user attached in this conversation',
        );
    }
    const action = await this.repository.createAction({
      threadId,
      accountId: auth.accountId,
      tool: dto.tool,
      method: dto.method,
      path: dto.path,
      body: (dto.body ?? undefined) as Prisma.InputJsonValue | undefined,
      bodyHash:
        dto.multipart || attachmentIds.length ? null : bodyHash(dto.body ?? {}),
      attachmentIds,
      uploadField: attachmentIds.length ? dto.uploadField : null,
      summary: dto.summary as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + ACTION_TTL_MS),
    });
    return toAction(action);
  }

  /**
   * Makes a confirmed attachment action's upload (2026-12-01). The backend builds the multipart body from the files
   * the user attached and calls its own API as the user (the same delegated token), with the action and the backend's
   * executor signature, so every guard and permission check applies and the copilot never supplies the bytes.
   */
  async execute(
    delegation: RequestDelegation,
    id: string,
    authorization: string,
  ): Promise<{ status: number; body: unknown }> {
    const action = await this.repository.findAction(id);
    if (
      !action ||
      action.threadId !== delegation.threadId ||
      action.accountId !== delegation.accountId
    )
      throw new NotFoundException('Action not found');
    if (action.attachmentIds.length === 0 || !action.uploadField)
      throw new BadRequestException('This action has no attachments to upload');
    if (action.status !== 'CONFIRMED' || action.consumedAt)
      throw new ConflictException(
        'This action was not confirmed, or was already used',
      );

    const files = await this.repository.threadAttachments(
      action.threadId,
      action.accountId,
      action.attachmentIds,
    );
    const form = new FormData();
    for (const file of files) {
      const stored = await this.files.open(file.objectRef);
      if (!stored) throw new ConflictException('An attached image is missing');
      const chunks: Buffer[] = [];
      for await (const chunk of stored.body)
        chunks.push(Buffer.from(chunk as Uint8Array));
      form.append(
        action.uploadField,
        new Blob([new Uint8Array(Buffer.concat(chunks))], {
          type: stored.contentType,
        }),
        `${file.id}.webp`,
      );
    }
    const response = await fetch(`${this.selfUrl()}${action.path}`, {
      method: action.method,
      headers: {
        authorization,
        [COPILOT_ACTION_HEADER]: id,
        [COPILOT_EXECUTOR_HEADER]: this.delegation.executorSignature(id),
      },
      body: form,
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text ? (JSON.parse(text) as unknown) : null,
    };
  }

  /** This backend's own API, where it is listening now. */
  private selfUrl(): string {
    const address = this.http.httpAdapter.getHttpServer().address() as {
      port: number;
    } | null;
    if (!address)
      throw new ServiceUnavailableException('The API is not listening');
    return `http://127.0.0.1:${address.port}/api/v1`;
  }

  async recordResult(
    delegation: RequestDelegation,
    id: string,
    { status }: ActionResultDto,
  ): Promise<void> {
    if (!(await this.repository.recordResult(id, delegation.threadId, status)))
      throw new ConflictException('This action was not confirmed and used');
  }

  // ── Proactive nudges (2026-12-16) ──

  /**
   * The browser says what the user is looking at; the agents service (rules only, with a read-only token) may
   * answer with one offer. Its full proposal stays in Redis under the account's key; the browser gets what to show.
   */
  async signal(
    auth: AuthenticatedSession,
    dto: SignalDto,
  ): Promise<{ nudge: NudgeDto | null }> {
    this.requireAgents();
    if (!(await this.nudges.allow(auth.accountId)))
      throw new HttpException(
        'Too many signals; try again in a minute',
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const answer = agentNudgeResponseSchema.safeParse(
      await this.agents.json(
        '/v1/nudges',
        {
          accountId: auth.accountId,
          platformRole: auth.platformRole,
          delegatedToken: this.delegation.mintReadOnly(auth),
          signal: dto,
        },
        NUDGE_TIMEOUT_MS,
      ),
    );
    // A nudge that is not exactly what the browser may show, or proposes a write outside the allow-list, is dropped.
    if (!answer.success) {
      this.logger.warn(
        `Dropped a malformed nudge (${answer.error.issues.map((i) => i.path.join('.')).join(', ')})`,
      );
      return { nudge: null };
    }
    const nudge = answer.data.nudge;
    if (!nudge || dto.muted.includes(nudge.key)) return { nudge: null };
    if (nudge.proposal.type === 'server') {
      const refused = nudge.proposal.actions.find(
        (action) => !isNudgeWritable(action.method, action.path),
      );
      if (refused) {
        this.logger.warn(
          `Dropped a ${nudge.kind} nudge: ${refused.method} ${refused.path} is not a change a nudge may make`,
        );
        return { nudge: null };
      }
    }

    const id = randomUUID();
    const stored: StoredNudge = { nudge, pageContext: dto.pageContext };
    await this.nudges.put(auth.accountId, id, stored);
    const { proposal, ...display } = nudge;
    return {
      nudge: {
        id,
        ...display,
        proposal:
          proposal.type === 'server'
            ? { type: 'server', steps: proposal.actions.length }
            : proposal,
      },
    };
  }

  /** Takes the nudge out of Redis, so it is answered at most once and only by the account it was offered to. */
  async takeNudge(auth: AuthenticatedSession, id: string): Promise<StoredNudge> {
    const stored = storedNudgeSchema.safeParse(
      await this.nudges.take(auth.accountId, id),
    );
    if (!stored.success)
      throw new ConflictException(
        'This suggestion was already answered or has expired',
      );
    return stored.data;
  }

  /**
   * The user accepted a server nudge. Their tap is the approval (FR-14): each step becomes a CONFIRMED action in
   * the account's nudge thread, and the agents service then makes exactly those calls through the action gate.
   * If the agents service cannot be reached, the actions are withdrawn and nothing runs.
   */
  async startNudge(
    auth: AuthenticatedSession,
    nudge: AgentNudgeDto,
  ): Promise<NudgeRun> {
    if (nudge.proposal.type !== 'server')
      throw new BadRequestException('This suggestion has nothing to run');
    this.requireAgents();
    const { threadId, actions } = await this.approveNudge(auth, nudge);
    const actionIds = actions.map((action) => action.id);
    try {
      const upstream = await this.agents.post(
        '/v1/nudges/execute',
        {
          threadId,
          accountId: auth.accountId,
          platformRole: auth.platformRole,
          delegatedToken: this.delegation.mint({
            sessionId: auth.sessionId,
            accountId: auth.accountId,
            threadId,
          }),
          kind: nudge.kind,
          actions,
          recheck: nudge.proposal.recheck,
        },
        NUDGE_EXECUTE_TIMEOUT_MS,
        'text/event-stream',
      );
      if (!upstream.body)
        throw new ServiceUnavailableException(
          'The copilot is not available right now',
        );
      return {
        threadId,
        actionIds,
        kind: nudge.kind,
        stream: upstream.body as unknown as AsyncIterable<Uint8Array>,
      };
    } catch (error) {
      await this.finishNudge(
        threadId,
        actionIds,
        'Not carried out: the assistant could not be reached.',
      );
      throw error;
    }
  }

  /** Records the approval: the nudge thread (made on first use), what was approved, and one confirmed action a step. */
  @Transactional()
  private async approveNudge(auth: AuthenticatedSession, nudge: AgentNudgeDto) {
    const thread =
      (await this.repository.findThreadByTitle(
        auth.accountId,
        NUDGE_THREAD_TITLE,
      )) ??
      (await this.repository.createThread(auth.accountId, NUDGE_THREAD_TITLE));
    const now = new Date();
    const actions: {
      id: string;
      method: string;
      path: string;
      body: Record<string, unknown> | null;
    }[] = [];
    for (const step of nudge.proposal.type === 'server'
      ? nudge.proposal.actions
      : []) {
      const action = await this.repository.createAction({
        threadId: thread.id,
        accountId: auth.accountId,
        tool: step.tool,
        method: step.method,
        path: step.path,
        body: (step.body ?? undefined) as Prisma.InputJsonValue | undefined,
        // Hashed as createAction does, so the action gate matches the call the agents service makes.
        bodyHash: bodyHash(step.body ?? {}),
        attachmentIds: [],
        uploadField: null,
        summary: { title: step.title, fields: step.fields },
        status: PendingActionStatus.CONFIRMED,
        decidedAt: now,
        expiresAt: new Date(now.getTime() + ACTION_TTL_MS),
      });
      actions.push({
        id: action.id,
        method: step.method,
        path: step.path,
        body: step.body ?? null,
      });
    }
    await this.repository.addMessage(
      thread.id,
      CopilotMessageRole.USER,
      `Approved: ${nudge.ask}`,
      [
        {
          type: 'nudge-answer',
          kind: nudge.kind,
          key: nudge.key,
          actionIds: actions.map((action) => action.id),
        },
      ],
    );
    await this.repository.touchThread(thread.id);
    return { threadId: thread.id, actions };
  }

  /** The end of a nudge's run: steps it did not use are withdrawn, and the outcome is stored as the reply. */
  async finishNudge(
    threadId: string,
    actionIds: string[],
    text: string,
    links: { label: string; href: string }[] = [],
  ): Promise<void> {
    await this.repository.cancelUnused(actionIds);
    await this.repository.addMessage(
      threadId,
      CopilotMessageRole.ASSISTANT,
      text,
      links.length ? [{ type: 'nudge-result', links }] : undefined,
    );
  }

  /**
   * The user accepted a fill nudge: the agents service (read-only token) works out values for the work form, and
   * the browser puts them in. Nothing is saved; the user still submits the form.
   */
  async fillNudge(
    auth: AuthenticatedSession,
    { nudge, pageContext }: StoredNudge,
    form: AnswerNudgeDto['form'],
  ): Promise<{
    form: string;
    values: Record<string, unknown>;
    note?: string;
  }> {
    if (nudge.proposal.type !== 'fill' || form?.name !== nudge.proposal.form)
      throw new BadRequestException(
        'Send the current values of the form this suggestion fills',
      );
    this.requireAgents();
    const known =
      pageContext.form?.name === form.name ? pageContext.form.fields : [];
    const answer = agentFillResponseSchema.safeParse(
      await this.agents.json(
        '/v1/nudges/fill',
        {
          accountId: auth.accountId,
          platformRole: auth.platformRole,
          delegatedToken: this.delegation.mintReadOnly(auth),
          kind: nudge.kind,
          form: {
            name: form.name,
            fields: known.length ? known : Object.keys(form.values),
            values: form.values,
          },
          pageContext,
        },
        NUDGE_FILL_TIMEOUT_MS,
      ),
    );
    if (!answer.success) {
      this.logger.warn('The agents service sent an unusable form fill');
      throw new ServiceUnavailableException(
        'The copilot is not available right now',
      );
    }
    return { form: form.name, ...answer.data };
  }

  private requireAgents(): void {
    if (!this.agents.configured || !this.delegation.enabled)
      throw new ServiceUnavailableException(
        'The copilot is not available right now',
      );
  }

  private async ownThread(
    auth: AuthenticatedSession,
    threadId: string,
  ): Promise<ThreadView> {
    const thread = await this.repository.findThread(threadId);
    if (!thread || thread.accountId !== auth.accountId)
      throw new NotFoundException('Thread not found');
    return thread;
  }
}

const titleFrom = (message: string) =>
  message.length <= 60 ? message : `${message.slice(0, 57).trimEnd()}…`;

const toThread = (t: ThreadView): ThreadDto => ({
  id: t.id,
  title: t.title,
  createdAt: t.createdAt.toISOString(),
  updatedAt: t.updatedAt.toISOString(),
});

const toMessage = (m: MessageView): MessageDto => ({
  id: m.id,
  role: m.role,
  content: m.content,
  parts: (m.parts as Record<string, unknown>[] | null) ?? null,
  createdAt: m.createdAt.toISOString(),
});

const toAction = (a: ActionView): ActionDto => ({
  id: a.id,
  threadId: a.threadId,
  tool: a.tool,
  method: a.method,
  path: a.path,
  body: (a.body as Record<string, unknown> | null) ?? null,
  summary: a.summary as ActionDto['summary'],
  status: a.status,
  attachmentIds: a.attachmentIds,
  createdAt: a.createdAt.toISOString(),
  expiresAt: a.expiresAt.toISOString(),
});
