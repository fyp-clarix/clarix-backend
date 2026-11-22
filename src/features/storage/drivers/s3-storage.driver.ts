import { DeleteObjectCommand, GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Readable } from 'node:stream';
import type { Bucket, StorageDriver, StoredObject } from '../storage.types.js';

type S3Config = { endpoint: string; region: string; accessKeyId: string; secretAccessKey: string; buckets: Record<Bucket, string> };

// Supabase Storage through its S3-compatible API, with storage-only access keys (never the
// service-role key). Path-style addressing is what Supabase's S3 endpoint expects.
export class S3StorageDriver implements StorageDriver {
  private readonly client: S3Client;

  constructor(private readonly config: S3Config) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: true,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    });
  }

  async put(bucket: Bucket, key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.buckets[bucket],
        Key: key,
        Body: body,
        ContentType: contentType,
        // Keys never change content, so browsers may cache public images for good.
        CacheControl: bucket === 'media' ? 'public, max-age=31536000, immutable' : 'private, no-store',
      }),
    );
  }

  async get(bucket: Bucket, key: string): Promise<StoredObject | null> {
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.config.buckets[bucket], Key: key }));
      if (!res.Body) return null;
      return { body: res.Body as Readable, contentType: res.ContentType ?? 'application/octet-stream', byteSize: res.ContentLength ?? null };
    } catch (e) {
      if (e instanceof NoSuchKey) return null;
      throw e;
    }
  }

  async delete(bucket: Bucket, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.config.buckets[bucket], Key: key }));
  }
}
