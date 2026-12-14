import { z } from 'zod';
import {
  MembershipRole,
  NotificationKind,
} from '../../generated/prisma/enums.js';

// What a <feature>.notification.ts file needs to define its notifications. Zod only, no Nest imports, like
// <feature>.activity-log.ts.

// Who is told. A role group is the organization's active members holding one of the roles; system admins are
// every active SYSTEM_ADMIN account. The actor is always left out.
export const recipientSchema = z.union([
  z.strictObject({ accountId: z.uuid() }),
  z.strictObject({
    organizationId: z.uuid(),
    roles: z.array(z.enum(MembershipRole)).min(1),
  }),
  z.strictObject({ systemAdmins: z.literal(true) }),
]);

// A name or title shown in the text: an event, request or organization name, or an item's description,
// which the emitter shortens to this length. Never free text a person wrote about themselves or others.
export const displayTextSchema = z.string().min(1).max(200);

// A TRNSK amount, up to the token's 18 decimals.
export const tokenAmountSchema = z.string().regex(/^\d+(\.\d{1,18})?$/);

// Its own once-only key, for a notification no activity-log entry carries (a health alert); one emitted with
// an entry uses "activity:<id>".
const sourceKeySchema = z
  .string()
  .max(200)
  .regex(/^[a-z][a-z-]*:[A-Za-z0-9:._-]+$/);

/**
 * One notification type: whether it asks for action, what it links to, and the safe values its text needs.
 * params is strict, so a field not listed here (an email, a reason, an address) is refused.
 */
export function notificationType<
  const T extends string,
  const S extends string,
  P extends z.ZodRawShape,
>(type: T, definition: { kind: NotificationKind; subjectType: S; params: P }) {
  return {
    kind: definition.kind,
    schema: z.strictObject({
      type: z.literal(type),
      to: z.array(recipientSchema).min(1),
      subjectType: z.literal(definition.subjectType),
      subjectId: z.uuid(),
      params: z.strictObject(definition.params),
      sourceKey: sourceKeySchema.optional(),
      // The actor is normally left out of their own action's notifications; true keeps them in (e.g. a low-stock
      // alert, which is about the stock's state, not about who changed it).
      includeActor: z.boolean().optional(),
    }),
  };
}
