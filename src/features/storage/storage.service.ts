import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/index.js';
import { type Bucket, STORAGE_DRIVER, type StorageDriver, type StoredObject } from './storage.types.js';

// Turns a stored media key into its public URL (null stays null). Mappers take one so they stay plain functions.
export type MediaUrl = (key: string | null) => string | null;

// The one entry point to stored files. Callers never see which driver is in use.
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly mediaBase: string;

  constructor(
    @Inject(STORAGE_DRIVER) private readonly driver: StorageDriver,
    config: ConfigService<Env, true>,
  ) {
    // Local files are served by GET /api/v1/media/:key; S3 media straight from the public bucket.
    this.mediaBase =
      config.get('STORAGE_DRIVER', { infer: true }) === 's3'
        ? config.getOrThrow('MEDIA_PUBLIC_BASE_URL', { infer: true }).replace(/\/$/, '')
        : '/api/v1/media';
  }

  put(bucket: Bucket, key: string, body: Buffer, contentType: string): Promise<void> {
    return this.driver.put(bucket, key, body, contentType);
  }

  get(bucket: Bucket, key: string): Promise<StoredObject | null> {
    return this.driver.get(bucket, key);
  }

  // Best effort: a leftover object only wastes space, so a failed delete is logged, not thrown.
  async deleteQuietly(bucket: Bucket, key: string): Promise<void> {
    try {
      await this.driver.delete(bucket, key);
    } catch (e) {
      this.logger.warn(`Could not delete ${bucket}/${key}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** The public URL of a media object, or null for no picture. Never used for the private proofs bucket. */
  mediaUrl(key: string | null): string | null {
    return key ? `${this.mediaBase}/${key}` : null;
  }

  /** mediaUrl as a standalone function, for passing to mappers. */
  readonly media: MediaUrl = (key) => this.mediaUrl(key);
}
