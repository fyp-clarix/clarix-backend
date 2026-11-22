import { applyDecorators, BadRequestException, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBadRequestResponse, ApiBody, ApiConsumes, ApiPayloadTooLargeResponse } from '@nestjs/swagger';
import { MAX_IMAGE_BYTES } from './image.service.js';

/**
 * A multipart upload with one image in the "file" field, held in memory. Files over 5 MB are refused
 * with 413 before they are read; the type is checked from the bytes afterwards by ImageService.
 */
export const ImageUpload = () =>
  applyDecorators(
    UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1 } })),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary', description: 'JPEG, PNG or WebP, at most 5 MB' } } },
    }),
    ApiBadRequestResponse({ description: 'No file, or not a JPEG, PNG or WebP image' }),
    ApiPayloadTooLargeResponse({ description: 'Larger than 5 MB' }),
  );

// The part of multer's file object the routes use.
export type UploadedImage = { buffer: Buffer } | undefined;

/** The uploaded bytes, or a 400 when the "file" field is missing. */
export function uploadedBytes(file: UploadedImage): Buffer {
  if (!file?.buffer?.length) throw new BadRequestException('Attach an image in the "file" field');
  return file.buffer;
}
