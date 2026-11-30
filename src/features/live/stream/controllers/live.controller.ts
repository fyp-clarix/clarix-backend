import { Controller, Header, Headers, type MessageEvent, Sse } from '@nestjs/common';
import { ApiOkResponse, ApiProduces, ApiUnauthorizedResponse } from '@nestjs/swagger';
import type { Observable } from 'rxjs';
import { CurrentSession } from '../../../auth/decorators/current-session.decorator.js';
import type { AuthenticatedSession } from '../../../auth/session/session.types.js';
import { LiveHub } from '../live-hub.js';

const STREAM = [
  'Server-sent events. Each event is named after what changed (notification, unread-count, wallet,',
  'organization-wallet, provider-order, request, event, public-event, mission, assignment, participation, volunteer-assignment,',
  'money-trail, organization-application, admin-event; plus ready and ping) and carries { id, data }, where data',
  'is that resource as its REST read returns it to this viewer. Reconnecting with Last-Event-ID replays missed',
  'notifications.',
].join(' ');

// The signed-in account's live updates: its own, its organization's and its event workspaces', plus public ones.
@Controller('live')
@ApiUnauthorizedResponse({ description: 'No valid session' })
export class LiveController {
  constructor(private readonly hub: LiveHub) {}

  @Sse()
  // Asks reverse proxies (nginx-style) not to buffer the stream.
  @Header('X-Accel-Buffering', 'no')
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: STREAM })
  stream(@CurrentSession() auth: AuthenticatedSession, @Headers('last-event-id') lastEventId?: string): Observable<MessageEvent> {
    return this.hub.connect(auth, lastEventId);
  }
}
