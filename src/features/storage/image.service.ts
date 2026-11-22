import { BadRequestException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import sharp, { type Metadata, type ResizeOptions } from 'sharp';

// Upload limits. The size limit is enforced before parsing by the upload interceptor (413); the pixel
// limit stops a small file that decodes to a huge bitmap (a decompression bomb).
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_INPUT_PIXELS = 40_000_000;
const ACCEPTED = new Set(['jpeg', 'png', 'webp']);

export type ImageProfile = 'avatar' | 'logo' | 'cover' | 'item' | 'proof';

// Square crops for faces and logos, a 16:9 crop for covers, and a bounded longest side for photos
// where the whole frame matters (items, proof).
const RESIZE: Record<ImageProfile, ResizeOptions> = {
  avatar: { width: 256, height: 256, fit: 'cover' },
  logo: { width: 256, height: 256, fit: 'cover' },
  cover: { width: 1600, height: 900, fit: 'cover' },
  item: { width: 800, height: 800, fit: 'inside', withoutEnlargement: true },
  proof: { width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true },
};

export type ProcessedImage = { bytes: Buffer; contentType: 'image/webp'; byteSize: number; sha256: string };

@Injectable()
export class ImageService {
  /**
   * Checks an upload by its bytes (not its name or declared type), then re-encodes it: turned upright,
   * resized for its profile, saved as WebP. Re-encoding drops all metadata, including EXIF GPS location.
   */
  async process(input: Buffer, profile: ImageProfile): Promise<ProcessedImage> {
    let metadata: Metadata;
    try {
      metadata = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
    } catch {
      throw new BadRequestException('Upload a JPEG, PNG or WebP image');
    }
    if (!metadata.format || !ACCEPTED.has(metadata.format)) throw new BadRequestException('Upload a JPEG, PNG or WebP image');
    if ((metadata.pages ?? 1) > 1) throw new BadRequestException('Animated images are not supported');

    let bytes: Buffer;
    try {
      // No withMetadata(): sharp writes none of the input's EXIF, ICC or XMP by default.
      bytes = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS }).rotate().resize(RESIZE[profile]).webp({ quality: 82 }).toBuffer();
    } catch {
      throw new BadRequestException('This image could not be read');
    }

    return { bytes, contentType: 'image/webp', byteSize: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }
}
