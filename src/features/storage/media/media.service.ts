import { Injectable, NotFoundException } from '@nestjs/common';
import { TransactionHost } from '@nestjs-cls/transactional';
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { ImageService, type ImageProfile } from '../image.service.js';
import { MediaRepository, type MediaTarget } from './media.repository.js';
import { StorageService } from '../storage.service.js';

// What a caller records once the row has its new image: the stored file's hash, or null when removed.
// Runs in the same transaction as the row change, so a failed log undoes the change.
export type OnMediaChanged = (sha256: string | null) => Promise<void>;

const PROFILE: Record<MediaTarget, ImageProfile> = { avatar: 'avatar', logo: 'logo', cover: 'cover', item: 'item' };

@Injectable()
export class MediaService {
  constructor(
    private readonly images: ImageService,
    private readonly storage: StorageService,
    private readonly repository: MediaRepository,
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<PrismaService>>,
  ) {}

  /**
   * Replaces a row's picture: process and store the new file, swap the key in a transaction (with the
   * caller's log row), then delete the old file. If the swap fails, the new file is deleted instead.
   * Callers check permission and that the row is theirs first.
   */
  async replace(target: MediaTarget, id: string, upload: Buffer, notFound: string, onChanged?: OnMediaChanged): Promise<{ url: string }> {
    const image = await this.images.process(upload, PROFILE[target]);
    const key = `${randomUUID()}.webp`;
    await this.storage.put('media', key, image.bytes, image.contentType);

    let previous: string | null;
    try {
      previous = await this.txHost.withTransaction(async () => {
        const swapped = await this.repository.swapKey(target, id, key);
        if (!swapped) throw new NotFoundException(notFound);
        await onChanged?.(image.sha256);
        return swapped.previous;
      });
    } catch (e) {
      await this.storage.deleteQuietly('media', key);
      throw e;
    }

    if (previous) await this.storage.deleteQuietly('media', previous);
    return { url: this.storage.mediaUrl(key)! };
  }

  /** Removes a row's picture, so the placeholder shows. Nothing happens if it had none. */
  async remove(target: MediaTarget, id: string, notFound: string, onChanged?: OnMediaChanged): Promise<void> {
    const previous = await this.txHost.withTransaction(async () => {
      const swapped = await this.repository.swapKey(target, id, null);
      if (!swapped) throw new NotFoundException(notFound);
      if (swapped.previous) await onChanged?.(null);
      return swapped.previous;
    });
    if (previous) await this.storage.deleteQuietly('media', previous);
  }
}
