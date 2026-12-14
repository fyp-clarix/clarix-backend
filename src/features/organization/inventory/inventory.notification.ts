import { quantitySchema as quantity } from '../../../common/schemas.js';
import { NotificationKind } from '../../../generated/prisma/enums.js';
import { displayTextSchema as text, notificationType } from '../../notification/notification.schema.js';

// Notifications of inventory (S8). Registered in notification.types.ts.
// Keep this file free of Nest imports: it may import only zod, Prisma enums, common schemas and notification.schema.

export const inventoryNotifications = {
  // To the organization's ORG_ADMINs, LEAD_COORDINATORs and COORDINATORs (the actor included), once each time stock
  // falls to or below its alert level.
  LOW_STOCK: notificationType('LOW_STOCK', {
    kind: NotificationKind.ACTION,
    subjectType: 'OrganizationInventory',
    params: { stockName: text, availableQuantity: quantity, lowStockThreshold: quantity, unit: text },
  }),
} as const;
