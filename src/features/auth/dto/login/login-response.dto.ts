import { z } from 'zod';
import { meResponseSchema } from '../me-response.dto.js';
import { csrfTokenSchema } from '../../../../common/schemas.js';

// Same shape as GET /auth/me. The session token travels only in the HttpOnly cookie, never in the body.
export const loginResponseSchema = meResponseSchema.extend({
  csrfToken: csrfTokenSchema,
});

export type LoginResponseDto = z.output<typeof loginResponseSchema>;
