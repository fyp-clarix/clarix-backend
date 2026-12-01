import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { CopilotMessageRole } from '../../generated/prisma/enums.js';
import { bodyHash } from '../auth/delegation/copilot-action-gate.js';
import { DelegationService } from '../auth/delegation/delegation.service.js';
import type { AuthenticatedSession, RequestDelegation } from '../auth/session/session.types.js';
import { isCopilotWritable } from './copilot-routes.js';
import { type ActionView, CopilotRepository, type MessageView, type ThreadView } from './copilot.repository.js';
import type { ActionDto, ActionResultDto, CreateActionDto, MessageDto, ThreadDto, TurnDto } from './dto/copilot.dto.js';

/** How long a confirm card stays answerable. */
const ACTION_TTL_MS = 15 * 60 * 1000;
const DEFAULT_TITLE = 'New conversation';

/** What the backend sends the agents service for one turn. */
export type AgentTurn = {
  threadId: string;
  accountId: string;
  platformRole: string;
  message: string | null;
  action: { id: string; decision: 'confirm' | 'cancel' } | null;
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
  private readonly agentsUrl: string | undefined;
  private readonly serviceToken: string | undefined;

  constructor(
    private readonly repository: CopilotRepository,
    private readonly delegation: DelegationService,
    config: ConfigService<Env, true>,
  ) {
    this.agentsUrl = config.get('AGENTS_URL', { infer: true });
    this.serviceToken = config.get('AGENT_SERVICE_TOKEN', { infer: true });
  }

  async listThreads(auth: AuthenticatedSession): Promise<ThreadDto[]> {
    return (await this.repository.listThreads(auth.accountId)).map(toThread);
  }

  async createThread(auth: AuthenticatedSession, title?: string): Promise<ThreadDto> {
    return toThread(await this.repository.createThread(auth.accountId, title));
  }

  async listMessages(auth: AuthenticatedSession, threadId: string): Promise<MessageDto[]> {
    await this.ownThread(auth, threadId);
    return (await this.repository.listMessages(threadId)).map(toMessage);
  }

  async getAction(auth: AuthenticatedSession, id: string): Promise<ActionDto> {
    const action = await this.repository.findAction(id);
    if (!action || action.accountId !== auth.accountId) throw new NotFoundException('Action not found');
    return toAction(action);
  }

  /**
   * Records the user's side of a turn (their message, or their answer to a card) and returns what to send the
   * agents service. Answering a card is the only way an action becomes CONFIRMED.
   */
  async startTurn(auth: AuthenticatedSession, threadId: string, dto: TurnDto): Promise<{ url: string; serviceToken: string; turn: AgentTurn }> {
    if (!this.agentsUrl || !this.serviceToken || !this.delegation.enabled) throw new ServiceUnavailableException('The copilot is not available right now');
    const thread = await this.ownThread(auth, threadId);

    if (dto.action) {
      const decided = await this.repository.decide(dto.action.id, threadId, auth.accountId, dto.action.decision === 'confirm' ? 'CONFIRMED' : 'CANCELLED');
      if (!decided) throw new ConflictException('This card was already answered or has expired');
      await this.repository.addMessage(threadId, CopilotMessageRole.USER, dto.action.decision === 'confirm' ? 'Confirmed' : 'Cancelled', [
        { type: 'action-answer', actionId: dto.action.id, decision: dto.action.decision },
      ]);
    } else {
      await this.repository.addMessage(threadId, CopilotMessageRole.USER, dto.message!);
      if (thread.title === DEFAULT_TITLE) await this.repository.renameThread(threadId, titleFrom(dto.message!));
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
        delegatedToken: this.delegation.mint({ sessionId: auth.sessionId, accountId: auth.accountId, threadId }),
      },
    };
  }

  /** The agent's finished reply, stored once the stream ends. */
  async finishTurn(threadId: string, content: string, parts: unknown[] | null): Promise<void> {
    await this.repository.addMessage(threadId, CopilotMessageRole.ASSISTANT, content, (parts ?? undefined) as Prisma.InputJsonValue | undefined);
  }

  /** The copilot prepares a write for a confirm card. Only allow-listed routes, only in its own thread. */
  async createAction(auth: AuthenticatedSession, delegation: RequestDelegation, threadId: string, dto: CreateActionDto): Promise<ActionDto> {
    if (threadId !== delegation.threadId) throw new NotFoundException('Thread not found');
    if (!isCopilotWritable(dto.method, dto.path)) throw new BadRequestException('The copilot cannot make this change');
    const action = await this.repository.createAction({
      threadId,
      accountId: auth.accountId,
      tool: dto.tool,
      method: dto.method,
      path: dto.path,
      body: (dto.body ?? undefined) as Prisma.InputJsonValue | undefined,
      bodyHash: dto.multipart ? null : bodyHash(dto.body ?? {}),
      summary: dto.summary as Prisma.InputJsonValue,
      expiresAt: new Date(Date.now() + ACTION_TTL_MS),
    });
    return toAction(action);
  }

  async recordResult(delegation: RequestDelegation, id: string, { status }: ActionResultDto): Promise<void> {
    if (!(await this.repository.recordResult(id, delegation.threadId, status))) throw new ConflictException('This action was not confirmed and used');
  }

  private async ownThread(auth: AuthenticatedSession, threadId: string): Promise<ThreadView> {
    const thread = await this.repository.findThread(threadId);
    if (!thread || thread.accountId !== auth.accountId) throw new NotFoundException('Thread not found');
    return thread;
  }
}

const titleFrom = (message: string) => (message.length <= 60 ? message : `${message.slice(0, 57).trimEnd()}…`);

const toThread = (t: ThreadView): ThreadDto => ({ id: t.id, title: t.title, createdAt: t.createdAt.toISOString(), updatedAt: t.updatedAt.toISOString() });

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
  createdAt: a.createdAt.toISOString(),
  expiresAt: a.expiresAt.toISOString(),
});
