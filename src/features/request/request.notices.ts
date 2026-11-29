import type { NotifySpecInput } from '../notification/notification.service.js';
import type { ItemNotice } from '../notification/notice-context.js';
import { recipients } from '../notification/recipients.js';

/**
 * The target-met notices for an item, to the requester and the event lead, emitted by whichever action met
 * the target: a confirmed donation or a completed mission.
 */
export function targetsMet(item: ItemNotice, itemMet: boolean, requestMet: boolean): NotifySpecInput[] {
  const to = [recipients.requester(item.requester), ...recipients.lead(item.leadOrganizationId)];
  const subject = { subjectType: 'AidRequest', subjectId: item.requestId } as const;
  const notices: NotifySpecInput[] = [];
  if (itemMet) notices.push({ type: 'ITEM_TARGET_MET', to, ...subject, params: { requestTitle: item.requestTitle, itemDescription: item.itemDescription } });
  if (requestMet) notices.push({ type: 'REQUEST_TARGET_MET', to, ...subject, params: { requestTitle: item.requestTitle } });
  return notices;
}
