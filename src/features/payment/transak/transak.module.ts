import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/index.js';
import { TransakApiClient } from './transak-api.client.js';
import { TRANSAK_CLIENT, type TransakClient } from './transak.types.js';

// The Transak staging client. The e2e suite overrides TRANSAK_CLIENT with its fake.
@Module({
  providers: [
    {
      provide: TRANSAK_CLIENT,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): TransakClient => {
        switch (config.get('TRANSAK_DRIVER', { infer: true })) {
          case 'transak':
            return new TransakApiClient({
              apiKey: config.getOrThrow('TRANSAK_API_KEY', { infer: true }),
              apiSecret: config.getOrThrow('TRANSAK_API_SECRET', { infer: true }),
              // The widget is opened from the frontend; its first allowed origin names the domain.
              referrerDomain: new URL(config.get('FRONTEND_ORIGINS', { infer: true })[0]).hostname,
              environment: config.get('TRANSAK_ENV', { infer: true }),
            });
          case 'test':
            throw new Error('TRANSAK_DRIVER=test: the e2e suite must override TRANSAK_CLIENT with its fake');
        }
      },
    },
  ],
  exports: [TRANSAK_CLIENT],
})
export class TransakModule {}
