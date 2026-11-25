import { applyDecorators, BadRequestException, UseInterceptors } from '@nestjs/common';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { ApiBadRequestResponse, ApiBody, ApiConsumes, ApiPayloadTooLargeResponse } from '@nestjs/swagger';
import { MAX_IMAGE_BYTES } from '../image.service.js';

export const ImageUpload = ({ field = 'file', maxFiles = 1 }: ImageUploadOptions = {}) => {
  const limits = { fileSize: MAX_IMAGE_BYTES, files: maxFiles };
  const binary = { type: 'string', format: 'binary' } as const;
  const many = maxFiles > 1;

  return applyDecorators(
    UseInterceptors(many ? FilesInterceptor(field, maxFiles, { limits }) : FileInterceptor(field, { limits })),
    ApiConsumes('multipart/form-data'),
    ApiBody({
      schema: {
        type: 'object',
        required: [field],
        properties: {
          [field]: many
            ? { type: 'array', items: binary, minItems: 1, maxItems: maxFiles, description: `1–${maxFiles} JPEG, PNG or WebP images, each at most 5 MB` }
            : { ...binary, description: 'JPEG, PNG or WebP, at most 5 MB' },
        },
      },
    }),
    ApiBadRequestResponse({
      description: many ? `No image, more than ${maxFiles} files, or a file that is not a JPEG, PNG or WebP image` : 'No file, or not a JPEG, PNG or WebP image',
    }),
    ApiPayloadTooLargeResponse({ description: 'Larger than 5 MB' }),
  );
};

type ImageUploadOptions = {
  field?: string;
  maxFiles?: number;
};

// The part of multer's file object the routes use.
export type UploadedImage = { buffer: Buffer } | undefined;

/** The uploaded bytes, or a 400 when the "file" field is missing. */
export function uploadedBytes(file: UploadedImage): Buffer {
  if (!file?.buffer?.length) throw new BadRequestException('Attach an image in the "file" field');
  return file.buffer;
}

/** The uploaded images' bytes, or a 400 when none came. */
export function uploadedImages(files: UploadedImage[] | undefined, field = 'photos'): Buffer[] {
  const buffers = (files ?? []).map((f) => f?.buffer).filter((b): b is Buffer => Boolean(b?.length));
  if (buffers.length === 0) throw new BadRequestException(`Attach at least one image in the "${field}" field`);
  return buffers;
}
