import { Controller, Header, type MessageEvent, Sse } from '@nestjs/common';
import { ApiOkResponse, ApiProduces } from '@nestjs/swagger';
import type { Observable } from 'rxjs';
import { Public } from '../../../auth/decorators/public.decorator.js';
import { LiveHub } from '../live-hub.js';

// Signed out: public event pages and the transparency ledger (public-event and money-trail events only).
@Controller('public/live')
@Public()
export class PublicLiveController {
  constructor(private readonly hub: LiveHub) {}

  @Sse()
  @Header('X-Accel-Buffering', 'no')
  @ApiProduces('text/event-stream')
  @ApiOkResponse({ description: 'Server-sent events: public-event and money-trail, each { id, data } as the public REST read returns it; plus ready and ping' })
  stream(): Observable<MessageEvent> {
    return this.hub.connect(null);
  }
}
