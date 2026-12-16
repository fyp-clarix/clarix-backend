import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaClient } from "../generated/prisma/client.js";
import { PrismaPg } from '@prisma/adapter-pg';
import { ConfigService } from "@nestjs/config";

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor(config: ConfigService) {
    super({
      adapter: new PrismaPg({
        connectionString: config.getOrThrow('DATABASE_URL'),
        max: config.getOrThrow<number>('DB_POOL_MAX'),
        // Hand idle connections back to the pooler, and fail a query that waits too long for one instead of hanging.
        idleTimeoutMillis: 10_000,
        connectionTimeoutMillis: 10_000,
      })
    })
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  } 
}
