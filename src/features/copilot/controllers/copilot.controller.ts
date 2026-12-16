import {
  Body,
  Controller,
  Get,
  Header,
  Headers,
  HttpCode,
  Logger,
  Param,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiProduces,
  ApiBadRequestResponse,
  ApiServiceUnavailableResponse,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import {
  CopilotWritable,
  UserOnly,
} from '../../auth/decorators/agent-access.decorator.js';
import { CurrentDelegation } from '../../auth/decorators/current-delegation.decorator.js';
import { CurrentSession } from '../../auth/decorators/current-session.decorator.js';
import type {
  AuthenticatedSession,
  RequestDelegation,
} from '../../auth/session/session.types.js';
import { CopilotService } from '../copilot.service.js';
import {
  ImageUpload,
  type UploadedImage,
  uploadedBytes,
} from '../../storage/decorators/image-upload.decorator.js';
import {
  type ActionDto,
  type AttachmentDto,
  attachmentSchema,
  type ActionResultDto,
  actionResultSchema,
  actionSchema,
  type CreateActionDto,
  createActionSchema,
  type CreateThreadDto,
  createThreadSchema,
  type AnswerNudgeDto,
  answerNudgeSchema,
  listMessagesResponseSchema,
  listThreadsResponseSchema,
  type MessageDto,
  nudgeLinkSchema,
  type SignalDto,
  signalResponseSchema,
  signalSchema,
  type NudgeDto,
  type ThreadDto,
  threadSchema,
  type TurnDto,
  turnSchema,
} from '../dto/copilot.dto.js';

const TURN_STREAM = [
  'Server-sent events relayed from the agents service: "progress" ({ text }, a short note on what the copilot is',
  'doing, e.g. "Checking stock…"), "token" ({ text }) while the reply is written, "card" (an action to confirm or a',
  'recommendation to decide), "final" ({ content, parts }, stored as the reply) and "error" ({ message }). A turn',
  'cannot be cancelled: it runs to the end and its reply is stored even if the page closes.',
].join(' ');

const NUDGE_STREAM = [
  'Server-sent events for an accepted nudge: "progress" ({ text }) while its steps run, "fill" ({ form, values,',
  'note? }) with values for the work form on screen, then "done" ({ text, links?, kind }) or "error" ({ message }),',
  'after which the stream ends. A server nudge runs to the end and its outcome is stored even if the page closes.',
].join(' ');

const sse = (event: string, data: unknown) =>
  `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

// The signed-in user's copilot (2026-12-01): conversations, turns streamed from the agents service, and the cards
// it prepares. Answering a card happens only here, by the user (never by a delegated token).
@Controller('copilot')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class CopilotController {
  private readonly logger = new Logger(CopilotController.name);

  constructor(private readonly copilot: CopilotService) {}

  @Get('threads')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: listThreadsResponseSchema,
    description: 'Most recent first',
  })
  async listThreads(
    @CurrentSession() auth: AuthenticatedSession,
  ): Promise<{ items: ThreadDto[] }> {
    return { items: await this.copilot.listThreads(auth) };
  }

  @Post('threads')
  @UserOnly()
  @ApiCreatedResponse({ standardSchema: threadSchema })
  createThread(
    @CurrentSession() auth: AuthenticatedSession,
    @Body({ schema: createThreadSchema }) dto: CreateThreadDto,
  ): Promise<ThreadDto> {
    return this.copilot.createThread(auth, dto.title);
  }

  @Get('threads/:threadId/messages')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: listMessagesResponseSchema,
    description: 'Oldest first',
  })
  @ApiNotFoundResponse({ description: 'Not one of your threads' })
  async listMessages(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('threadId', { schema: z.uuid() }) threadId: string,
  ): Promise<{ items: MessageDto[] }> {
    return { items: await this.copilot.listMessages(auth, threadId) };
  }

  /** One turn: the user's message or card answer goes to the agents service, and its reply streams back. */
  @Post('threads/:threadId/turns')
  @UserOnly()
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: TURN_STREAM })
  @ApiNotFoundResponse({ description: 'Not one of your threads' })
  @ApiConflictResponse({
    description: 'The card was already answered or has expired',
  })
  @ApiServiceUnavailableResponse({
    description: 'The agents service is not configured or not reachable',
  })
  async turn(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('threadId', { schema: z.uuid() }) threadId: string,
    @Body({ schema: turnSchema }) dto: TurnDto,
    @Res() res: Response,
  ): Promise<void> {
    const { url, serviceToken, turn } = await this.copilot.startTurn(
      auth,
      threadId,
      dto,
    );

    // No cancel (2026-12-01): closing the page stops the relay, not the turn; the reply is still stored.
    let open = true;
    res.on('close', () => (open = false));
    let upstream: globalThis.Response;
    try {
      upstream = await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'text/event-stream',
          authorization: `Service ${serviceToken}`,
        },
        body: JSON.stringify(turn),
        signal: AbortSignal.timeout(5 * 60 * 1000),
      });
    } catch {
      this.logger.warn('The agents service is unreachable');
      res
        .status(503)
        .json({
          statusCode: 503,
          message: 'The copilot is not available right now',
        });
      return;
    }
    if (!upstream.ok || !upstream.body) {
      this.logger.warn(`The agents service answered ${upstream.status}`);
      res
        .status(503)
        .json({
          statusCode: 503,
          message: 'The copilot is not available right now',
        });
      return;
    }

    this.openStream(res);

    // Relay every event as it arrives; keep the final one to store as the reply.
    let final: { content: string; parts: unknown[] | null } | null = null;
    try {
      await this.relay(
        res,
        () => open,
        upstream.body as unknown as AsyncIterable<Uint8Array>,
        (event, data) => {
          if (event !== 'final') return;
          const parsed = data as { content?: string; parts?: unknown[] };
          final = {
            content: parsed.content ?? '',
            parts: parsed.parts ?? null,
          };
        },
      );
    } catch (error) {
      this.logger.warn(
        `The copilot stream broke: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      const reply = final as { content: string; parts: unknown[] | null } | null;
      if (reply)
        await this.copilot.finishTurn(threadId, reply.content, reply.parts);
      if (open) res.end();
    }
  }

  private openStream(res: Response): void {
    res.status(200).set({
      'content-type': 'text/event-stream',
      'cache-control': 'no-store, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders();
  }

  /** Passes the agents service's stream on as it arrives (while the page is open), reporting each event's data. */
  private async relay(
    res: Response,
    isOpen: () => boolean,
    stream: AsyncIterable<Uint8Array>,
    onEvent: (event: string, data: Record<string, unknown>) => void,
  ): Promise<void> {
    const decoder = new TextDecoder();
    let buffer = '';
    for await (const chunk of stream) {
      const text = decoder.decode(chunk, { stream: true });
      if (isOpen()) res.write(text);
      buffer += text;
      let end: number;
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const data = /^data: (.+)$/m.exec(block)?.[1];
        if (!event || !data) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(data);
        } catch {
          continue;
        }
        // Every event carries a JSON object; anything else is passed on but not read here.
        if (parsed && typeof parsed === 'object')
          onEvent(event, parsed as Record<string, unknown>);
      }
    }
  }

  // ── Proactive nudges (2026-12-16) ──

  /** What the user is looking at; the answer is at most one small offer, or null. */
  @Post('signals')
  @UserOnly()
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({
    standardSchema: signalResponseSchema,
    description:
      'One nudge to offer, or null. A server proposal shows only its number of steps',
  })
  @ApiTooManyRequestsResponse({
    description: 'Over 20 signals a minute for this account',
  })
  @ApiServiceUnavailableResponse({
    description: 'The agents service or the nudge store is not available',
  })
  signal(
    @CurrentSession() auth: AuthenticatedSession,
    @Body({ schema: signalSchema }) dto: SignalDto,
  ): Promise<{ nudge: NudgeDto | null }> {
    return this.copilot.signal(auth, dto);
  }

  /** The user's answer to a nudge, once. Accepting is their approval of exactly what the nudge proposed. */
  @Post('nudges/:nudgeId/answer')
  @UserOnly()
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: NUDGE_STREAM })
  @ApiNoContentResponse({ description: 'Declined' })
  @ApiBadRequestResponse({
    description: 'A fill nudge accepted without the values of its form',
  })
  @ApiConflictResponse({
    description: 'Unknown, expired or already answered',
  })
  @ApiServiceUnavailableResponse({
    description:
      'The agents service or the nudge store is not available; nothing was run',
  })
  async answerNudge(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('nudgeId', { schema: z.uuid() }) id: string,
    @Body({ schema: answerNudgeSchema }) dto: AnswerNudgeDto,
    @Res() res: Response,
  ): Promise<void> {
    const stored = await this.copilot.takeNudge(auth, id);
    if (dto.decision === 'decline') return void res.status(204).end();
    const { kind, proposal } = stored.nudge;

    // The browser carries out a screen nudge by itself; there is nothing to do here.
    if (proposal.type === 'screen') {
      this.openStream(res);
      return void res.end(sse('done', { text: 'Done.', kind }));
    }
    if (proposal.type === 'fill') {
      const filled = await this.copilot.fillNudge(auth, stored, dto.form);
      this.openStream(res);
      res.write(sse('fill', filled));
      return void res.end(
        sse('done', {
          text: filled.note ?? 'Filled in. Check it before you submit.',
          kind,
        }),
      );
    }

    // Like a turn: closing the page stops the relay, not the run; its outcome is still stored.
    let open = true;
    res.on('close', () => (open = false));
    const run = await this.copilot.startNudge(auth, stored.nudge);
    this.openStream(res);
    let outcome: {
      text: string;
      links: { label: string; href: string }[];
    } | null = null;
    try {
      await this.relay(
        res,
        () => open,
        run.stream,
        (event, data) => {
          const { text, message, links } = data;
          if (event === 'done')
            outcome = {
              text: typeof text === 'string' && text ? text : 'Done.',
              links: (Array.isArray(links) ? links : []).flatMap((link) => {
                const parsed = nudgeLinkSchema.safeParse(link);
                return parsed.success ? [parsed.data] : [];
              }),
            };
          else if (event === 'error')
            outcome = {
              text:
                typeof message === 'string' && message
                  ? message
                  : 'This could not be done.',
              links: [],
            };
        },
      );
    } catch (error) {
      this.logger.warn(
        `The nudge stream broke: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      const ended = outcome as {
        text: string;
        links: { label: string; href: string }[];
      } | null;
      const broken =
        'The connection broke before this finished. Check what was done before trying again.';
      await this.copilot.finishNudge(
        run.threadId,
        run.actionIds,
        ended?.text ?? broken,
        ended?.links,
      );
      if (open) {
        if (!ended) res.write(sse('error', { message: broken }));
        res.end();
      }
    }
  }

  // An image for the copilot to use (a picture to set, or mission proof); used only by a card the user confirms.
  @Post('threads/:threadId/attachments')
  @UserOnly()
  @ImageUpload()
  @ApiCreatedResponse({ standardSchema: attachmentSchema })
  @ApiNotFoundResponse({ description: 'Not one of your threads' })
  attach(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('threadId', { schema: z.uuid() }) threadId: string,
    @UploadedFile() file: UploadedImage,
  ): Promise<AttachmentDto> {
    return this.copilot.attach(auth, threadId, uploadedBytes(file));
  }

  @Get('attachments/:attachmentId')
  @Header('Cache-Control', 'private, no-store')
  @ApiProduces('image/webp')
  @ApiOkResponse({ description: 'The attached image (its owner only)' })
  @ApiNotFoundResponse({ description: 'Not one of your attachments' })
  async openAttachment(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('attachmentId', { schema: z.uuid() }) id: string,
  ): Promise<StreamableFile> {
    const file = await this.copilot.openAttachment(auth, id);
    return new StreamableFile(file.body, {
      type: file.contentType,
      length: file.byteSize ?? undefined,
    });
  }

  @Get('actions/:actionId')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ standardSchema: actionSchema })
  @ApiNotFoundResponse({ description: 'Not one of your actions' })
  getAction(
    @CurrentSession() auth: AuthenticatedSession,
    @Param('actionId', { schema: z.uuid() }) id: string,
  ): Promise<ActionDto> {
    return this.copilot.getAction(auth, id);
  }

  // ── Called by the copilot with a delegated token ──

  @Post('threads/:threadId/actions')
  @CopilotWritable()
  @ApiCreatedResponse({
    standardSchema: actionSchema,
    description: 'A card for the user to confirm',
  })
  @ApiForbiddenResponse({ description: 'Not called by the copilot' })
  createAction(
    @CurrentSession() auth: AuthenticatedSession,
    @CurrentDelegation() delegation: RequestDelegation,
    @Param('threadId', { schema: z.uuid() }) threadId: string,
    @Body({ schema: createActionSchema }) dto: CreateActionDto,
  ): Promise<ActionDto> {
    return this.copilot.createAction(auth, delegation, threadId, dto);
  }

  // A confirmed attachment action: the backend builds the upload from the stored images and makes it as the user.
  @Post('actions/:actionId/execute')
  @CopilotWritable()
  @ApiOkResponse({
    description: "The upload route's own answer, status mirrored",
  })
  @ApiBadRequestResponse({ description: 'The action has no attachments' })
  @ApiConflictResponse({ description: 'Not confirmed, or already used' })
  async execute(
    @CurrentDelegation() delegation: RequestDelegation,
    @Param('actionId', { schema: z.uuid() }) id: string,
    @Headers('authorization') authorization: string,
    @Res() res: Response,
  ): Promise<void> {
    const result = await this.copilot.execute(delegation, id, authorization);
    res.status(result.status).json(result.body);
  }

  @Post('actions/:actionId/result')
  @CopilotWritable()
  @HttpCode(204)
  @ApiNoContentResponse({ description: 'Outcome recorded' })
  @ApiForbiddenResponse({ description: 'Not called by the copilot' })
  @ApiConflictResponse({ description: 'The action was not confirmed and used' })
  recordResult(
    @CurrentDelegation() delegation: RequestDelegation,
    @Param('actionId', { schema: z.uuid() }) id: string,
    @Body({ schema: actionResultSchema }) dto: ActionResultDto,
  ): Promise<void> {
    return this.copilot.recordResult(delegation, id, dto);
  }
}
