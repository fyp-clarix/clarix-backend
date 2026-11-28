import { Controller, Get, Header, NotFoundException, Param, StreamableFile } from '@nestjs/common';
import { ApiNotFoundResponse, ApiOkResponse, ApiProduces } from '@nestjs/swagger';
import { z } from 'zod';
import { Public } from '../../../auth/decorators/public.decorator.js';
import { StorageService } from '../../storage.service.js';

// Serves the public media bucket when STORAGE_DRIVER=local (development and tests). With the S3 driver
// the URLs point at Supabase Storage directly and this route finds nothing.
@Controller('media')
@Public()
export class MediaController {
  constructor(private readonly storage: StorageService) {}

  @Get(':key')
  @Header('Cache-Control', 'public, max-age=31536000, immutable')
  @ApiProduces('image/webp')
  @ApiOkResponse({ description: 'The image' })
  @ApiNotFoundResponse({ description: 'No such image' })
  async getMedia(@Param('key', { schema: z.string().regex(/^[0-9a-f-]{36}\.webp$/) }) key: string): Promise<StreamableFile> {
    const object = await this.storage.get('media', key);
    if (!object) throw new NotFoundException('Image not found');
    return new StreamableFile(object.body, { type: object.contentType, length: object.byteSize ?? undefined });
  }
}
