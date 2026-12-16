import { TransactionHost } from '@nestjs-cls/transactional';
import type { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import {
  type CopilotMessageRole,
  PendingActionStatus,
} from '../../generated/prisma/enums.js';
import type { PrismaService } from '../../prisma/prisma.service.js';

const threadView = {
  id: true,
  accountId: true,
  title: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.CopilotThreadSelect;
const messageView = {
  id: true,
  role: true,
  content: true,
  parts: true,
  createdAt: true,
} satisfies Prisma.CopilotMessageSelect;
export const actionView = {
  id: true,
  threadId: true,
  accountId: true,
  tool: true,
  method: true,
  path: true,
  body: true,
  summary: true,
  status: true,
  attachmentIds: true,
  uploadField: true,
  consumedAt: true,
  createdAt: true,
  expiresAt: true,
} satisfies Prisma.PendingActionSelect;

export type ThreadView = Prisma.CopilotThreadGetPayload<{
  select: typeof threadView;
}>;
export type MessageView = Prisma.CopilotMessageGetPayload<{
  select: typeof messageView;
}>;
export type ActionView = Prisma.PendingActionGetPayload<{
  select: typeof actionView;
}>;

@Injectable()
export class CopilotRepository {
  constructor(
    private readonly txHost: TransactionHost<
      TransactionalAdapterPrisma<PrismaService>
    >,
  ) {}

  /** The account's chats, newest first. One nothing was ever said in is not a chat yet, so it is left out. */
  listThreads(accountId: string) {
    return this.txHost.tx.copilotThread.findMany({
      where: { accountId, messages: { some: {} } },
      orderBy: { updatedAt: 'desc' },
      take: 50,
      select: threadView,
    });
  }

  createThread(accountId: string, title?: string) {
    return this.txHost.tx.copilotThread.create({
      data: { accountId, ...(title && { title }) },
      select: threadView,
    });
  }

  findThread(id: string) {
    return this.txHost.tx.copilotThread.findUnique({
      where: { id },
      select: threadView,
    });
  }

  /** The account's oldest thread with this title: where its accepted nudges are kept. */
  findThreadByTitle(accountId: string, title: string) {
    return this.txHost.tx.copilotThread.findFirst({
      where: { accountId, title },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: threadView,
    });
  }

  renameThread(id: string, title: string) {
    return this.txHost.tx.copilotThread.update({
      where: { id },
      data: { title },
      select: { id: true },
    });
  }

  touchThread(id: string) {
    return this.txHost.tx.copilotThread.update({
      where: { id },
      data: { updatedAt: new Date() },
      select: { id: true },
    });
  }

  listMessages(threadId: string) {
    return this.txHost.tx.copilotMessage.findMany({
      where: { threadId },
      orderBy: { createdAt: 'asc' },
      take: 200,
      select: messageView,
    });
  }

  addMessage(
    threadId: string,
    role: CopilotMessageRole,
    content: string,
    parts?: Prisma.InputJsonValue,
  ) {
    return this.txHost.tx.copilotMessage.create({
      data: { threadId, role, content, parts },
      select: messageView,
    });
  }

  createAction(data: Prisma.PendingActionUncheckedCreateInput) {
    return this.txHost.tx.pendingAction.create({ data, select: actionView });
  }

  findAction(id: string) {
    return this.txHost.tx.pendingAction.findUnique({
      where: { id },
      select: actionView,
    });
  }

  createAttachment(data: Prisma.CopilotAttachmentUncheckedCreateInput) {
    return this.txHost.tx.copilotAttachment.create({
      data,
      select: { id: true, contentType: true, byteSize: true, createdAt: true },
    });
  }

  findAttachment(id: string) {
    return this.txHost.tx.copilotAttachment.findUnique({
      where: { id },
      select: {
        id: true,
        threadId: true,
        accountId: true,
        objectRef: true,
        contentType: true,
      },
    });
  }

  /** The thread's own attachments among `ids`, in the order asked. */
  async threadAttachments(threadId: string, accountId: string, ids: string[]) {
    const rows = await this.txHost.tx.copilotAttachment.findMany({
      where: { id: { in: ids }, threadId, accountId },
      select: { id: true, objectRef: true },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids
      .map((id) => byId.get(id))
      .filter((r): r is { id: string; objectRef: string } => !!r);
  }

  /** PENDING → CONFIRMED or CANCELLED by the user, once and before it expires. */
  async decide(
    id: string,
    threadId: string,
    accountId: string,
    status: 'CONFIRMED' | 'CANCELLED',
  ): Promise<boolean> {
    const { count } = await this.txHost.tx.pendingAction.updateMany({
      where: {
        id,
        threadId,
        accountId,
        status: PendingActionStatus.PENDING,
        expiresAt: { gt: new Date() },
      },
      data: { status, decidedAt: new Date() },
    });
    return count === 1;
  }

  /** Confirmed actions that were never used are withdrawn, so an approval does not outlive its run. */
  async cancelUnused(ids: string[]): Promise<void> {
    await this.txHost.tx.pendingAction.updateMany({
      where: {
        id: { in: ids },
        status: PendingActionStatus.CONFIRMED,
        consumedAt: null,
      },
      data: { status: PendingActionStatus.CANCELLED },
    });
  }

  /** The copilot reports how a confirmed, consumed action went. */
  async recordResult(
    id: string,
    threadId: string,
    status: 'EXECUTED' | 'FAILED',
  ): Promise<boolean> {
    const { count } = await this.txHost.tx.pendingAction.updateMany({
      where: {
        id,
        threadId,
        status: PendingActionStatus.CONFIRMED,
        consumedAt: { not: null },
      },
      data: { status },
    });
    return count === 1;
  }
}
