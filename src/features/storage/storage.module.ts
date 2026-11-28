import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { LocalStorageDriver } from './drivers/local-storage.driver.js';
import { S3StorageDriver } from './drivers/s3-storage.driver.js';
import { ImageService } from './image.service.js';
import { MediaController } from './media/controllers/media.controller.js';
import { MediaRepository } from './media/media.repository.js';
import { MediaService } from './media/media.service.js';
import { ProofStorageService } from './proof-storage.service.js';
import { StorageService } from './storage.service.js';
import { STORAGE_DRIVER, type StorageDriver } from './storage.types.js';

// Uploaded images. Global, because every module that returns a picture needs StorageService.mediaUrl.
@Global()
@Module({
  controllers: [MediaController],
  providers: [
    {
      provide: STORAGE_DRIVER,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>): StorageDriver =>
        config.get('STORAGE_DRIVER', { infer: true }) === 's3'
          ? new S3StorageDriver({
              endpoint: config.getOrThrow('S3_ENDPOINT', { infer: true }),
              region: config.get('S3_REGION', { infer: true }),
              accessKeyId: config.getOrThrow('S3_ACCESS_KEY_ID', { infer: true }),
              secretAccessKey: config.getOrThrow('S3_SECRET_ACCESS_KEY', { infer: true }),
              buckets: { media: config.get('MEDIA_BUCKET', { infer: true }), proofs: config.get('PROOF_BUCKET', { infer: true }) },
            })
          : new LocalStorageDriver(config.get('STORAGE_LOCAL_DIR', { infer: true })),
    },
    StorageService,
    ImageService,
    MediaRepository,
    MediaService,
    ProofStorageService,
  ],
  exports: [StorageService, ImageService, MediaService, ProofStorageService],
})
export class StorageModule {}
