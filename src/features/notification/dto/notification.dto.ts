import { z } from 'zod';
import { NotificationKind } from '../../../generated/prisma/enums.js';

// A notification as its recipient sees it. The page builds the text from type and params, and links to the
// subject.
export const notificationSchema = z.strictObject({
  id: z.uuid(),
  kind: z.enum(NotificationKind),
  type: z.string().meta({ example: 'DONATION_RECEIVED' }),
  subject: z.strictObject({ type: z.string(), id: z.uuid() }),
  params: z.record(z.string(), z.unknown()).meta({ description: 'Safe display values for the text, depending on type' }),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});

export const listNotificationsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  unread: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true')
    .meta({ description: 'Only unread ones' }),
});

export const listNotificationsResponseSchema = z.strictObject({
  items: z.array(notificationSchema),
  total: z.number().int(),
  unreadCount: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

export const unreadCountSchema = z.strictObject({ unreadCount: z.number().int() });

export type NotificationDto = z.infer<typeof notificationSchema>;
export type ListNotificationsQueryDto = z.output<typeof listNotificationsQuerySchema>;
export type ListNotificationsResponseDto = z.infer<typeof listNotificationsResponseSchema>;
export type UnreadCountDto = z.infer<typeof unreadCountSchema>;
