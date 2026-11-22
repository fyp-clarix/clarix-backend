import { createReadStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { Bucket, StorageDriver, StoredObject } from '../storage.types.js';

// Development and e2e tests: one folder per bucket under STORAGE_LOCAL_DIR. Every stored image is WebP.
export class LocalStorageDriver implements StorageDriver {
  private readonly root: string;

  constructor(dir: string) {
    this.root = resolve(dir);
  }

  async put(bucket: Bucket, key: string, body: Buffer): Promise<void> {
    await mkdir(join(this.root, bucket), { recursive: true });
    await writeFile(this.path(bucket, key), body);
  }

  async get(bucket: Bucket, key: string): Promise<StoredObject | null> {
    const path = this.path(bucket, key);
    try {
      const { size } = await stat(path);
      return { body: createReadStream(path), contentType: 'image/webp', byteSize: size };
    } catch {
      return null;
    }
  }

  async delete(bucket: Bucket, key: string): Promise<void> {
    await rm(this.path(bucket, key), { force: true });
  }

  // Keys are backend-generated "<uuid>.webp"; the check keeps a bad key from escaping the bucket folder.
  private path(bucket: Bucket, key: string): string {
    if (!/^[0-9a-f-]{36}\.webp$/.test(key)) throw new Error(`Invalid storage key: ${key}`);
    return join(this.root, bucket, key);
  }
}
