import { SetMetadata } from '@nestjs/common';

export const IS_EXTERNAL_WEBHOOK_KEY = 'isExternalWebhook';

// A server-to-server callback from a provider (Transak). It has no browser Origin, cookie or CSRF token, so
// SessionGuard skips all three; the handler must authenticate the call itself (a signed payload).
export const ExternalWebhook = () => SetMetadata(IS_EXTERNAL_WEBHOOK_KEY, true);
