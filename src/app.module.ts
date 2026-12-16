import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createObserveModule } from '@nestjs/observe';
import { envSchema, type Env } from './config/index.js';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './features/auth/auth.module.js';
import { AccountModule } from './features/account/account.module.js';
import { PrismaService } from './prisma/prisma.service.js';
import { ClsModule } from 'nestjs-cls';
import { ClsPluginTransactional } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'
import { OrganizationModule } from './features/organization/organization.module.js';
import { LookupModule } from './features/lookup/lookup.module.js';
import { EventModule } from './features/event/event.module.js';
import { RequestModule } from './features/request/request.module.js';
import { StorageModule } from './features/storage/storage.module.js';
import { MissionModule } from './features/mission/mission.module.js';
import { ChainModule } from './features/chain/chain.module.js';
import { DonationModule } from './features/donation/donation.module.js';
import { PaymentModule } from './features/payment/payment.module.js';
import { AuditModule } from './features/audit/audit.module.js';
import { SystemHealthModule } from './features/system-health/system-health.module.js';
import { LiveStreamModule } from './features/live/stream/live-stream.module.js';
import { ReportModule } from './features/report/report.module.js';
import { AgentModule } from './features/agent/agent.module.js';
import { CopilotModule } from './features/copilot/copilot.module.js';

export const { ObserveModule, ObserveInstrument } = createObserveModule();
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validationSchema: envSchema,
    }),
    ClsModule.forRoot({
      global: true,
      middleware: { mount: true },
      plugins: [
        new ClsPluginTransactional({
          imports: [PrismaModule],
          adapter: new TransactionalAdapterPrisma({
            prismaInjectionToken: PrismaService,
            defaultTxOptions: { timeout: 10_000 },
          }),
        }),
      ],
    }),
    // ObserveModule.forRootAsync({
    //   imports: [ConfigModule],
    //   inject: [ConfigService],
    //   useFactory: (config: ConfigService<Env, true>) => ({
    //     appKey: config.getOrThrow('OBSERVE_APP_KEY', { infer: true }),
    //     appSecret: config.getOrThrow('OBSERVE_APP_SECRET', { infer: true }),
    //     serviceId: 'clarix-backend',
    //   }),
    // }),
    PrismaModule,
    AuthModule,
    AccountModule,
    OrganizationModule,
    LookupModule,
    EventModule,
    RequestModule,
    StorageModule,
    ChainModule,
    MissionModule,
    DonationModule,
    PaymentModule,
    AuditModule,
    SystemHealthModule,
    LiveStreamModule,
    ReportModule,
    AgentModule,
    CopilotModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})

export class AppModule {}
