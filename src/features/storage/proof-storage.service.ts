import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { ImageService } from './image.service.js';
import { StorageService } from './storage.service.js';
import type { StoredObject } from './storage.types.js';

// The ProofArtifact fields for one stored proof photo.
export type StoredProof = { privateObjectRef: string; contentType: string; byteSize: number; sha256: string };

/**
 * Completion proof in the private bucket. Ready for S4: its completion declaration stores proof here
 * and a permission-checked route streams it with open(); viewers never get a bucket URL or signed link.
 */
@Injectable()
export class ProofStorageService {
  constructor(
    private readonly images: ImageService,
    private readonly storage: StorageService,
  ) {}

  async store(upload: Buffer): Promise<StoredProof> {
    const image = await this.images.process(upload, 'proof');
    const privateObjectRef = `${randomUUID()}.webp`;
    await this.storage.put('proofs', privateObjectRef, image.bytes, image.contentType);
    return { privateObjectRef, contentType: image.contentType, byteSize: image.byteSize, sha256: image.sha256 };
  }

  // For the caller's route to stream after its own permission check. null if the file is missing.
  open(privateObjectRef: string): Promise<StoredObject | null> {
    return this.storage.get('proofs', privateObjectRef);
  }

  // Undo a store() whose declaration failed to commit.
  discard(privateObjectRef: string): Promise<void> {
    return this.storage.deleteQuietly('proofs', privateObjectRef);
  }
}
