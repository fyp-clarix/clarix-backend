import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { LiveBus } from './live-bus.js';
import { LiveInterceptor } from './live.interceptor.js';
import { LivePublisher } from './live-publisher.js';
import { LiveRouter } from './live-router.js';

// The publishing side of live updates, imported by DomainEventModule and the workers. No feature imports, so
// features can depend on it; the stream side (LiveStreamModule) depends on the features instead.
@Module({
  providers: [LiveBus, LiveRouter, LivePublisher, { provide: APP_INTERCEPTOR, useClass: LiveInterceptor }],
  exports: [LiveBus, LivePublisher],
})
export class LiveBusModule {}
