// The Sirius chapter of the demo (2026-12-16): the copilot's history and what waits for a decision.
//
// History, each change made the real way (see sirius-desk.ts) so the mission, proposal, offer or stock row it claims
// really exists and its activity-log entries carry the approved action as their correlation id:
//   Kelantan (Kasih Monsun leads)   the demo's main event, with three requests of its own: nudges that commit own
//                                   stock into missions, offer them and (a volunteer's) accept one; a nudge the
//                                   backend refuses and one withdrawn before anything was sent; stock and volunteer
//                                   suggestions approved on their page; a partner accepting a proposal, a mission
//                                   cancelled and an invitation sent, each from a chat card.
//   Terengganu (Pantai Timur leads) a chat card commits own stock, a volunteer suggestion approved on its page, and
//                                   a nudge proposing a partner's stock.
//   General                         stock updated and added, and a member allowed to volunteer, all from chat.
//   Admin                           an event featured from chat.
// Waiting for a decision: duplicate-request flags (two for Kelantan's lead, one for Terengganu's) and one suspicious
// appeal (the admin), raised
// exactly as the agents' flags-v1 would raise them. No allocation or volunteer suggestion is left pending: those are
// worked out when someone opens the list.
import { type ApiClient, ApiError, type Session } from './api-client.js';
import { DUPLICATE_WINDOW_HOURS, FLAG_RULE_VERSION, PyFloat, TITLE_SIMILARITY, distanceKm, g, inputHash, suspiciousAppeal, titleSimilarity } from './agent-rules.js';
import { SiriusDesk, type Step } from './sirius-desk.js';
import { CATEGORY, REQUEST_PLACE, STOCK } from './stories/catalogue.js';
import { EVENTS } from './stories/events.js';
import { ORGANIZATIONS } from './stories/organizations.js';
import { DUPLICATES, KELANTAN_DESKS, LARGE_APPEAL, NEW_STOCK, TERENGGANU_DESK, type DeskStory } from './stories/sirius.js';
import { requestKey, type Role, type World } from './stories/world.js';

export type SiriusContext = {
  api: ApiClient;
  as: (email: string) => Promise<Session>;
  world: World;
  /** Ids the driver collected, by story key. */
  orgId: Map<string, string>;
  siteIds: Map<string, string[]>;
  eventId: Map<string, string>;
  inventory: Map<string, Map<string, string>>;
  requests: Record<string, { id: string; items: string[] }>;
};

type Point = { latitude: number; longitude: number };
type Contribution = { id: string; remainingQuantity: string; inventory: { id: string; name: string; unit: string; category: { id: string; code: string }; location: Point & { name: string } } };
type Participation = { organization: { id: string; name: string }; status: string; contributions: Contribution[] };
type EventDetail = { event: { id: string; title: string }; participations: Participation[] };
type FiledRequest = { id: string; title: string; location: Point; items: { id: string; description: string }[] };
type Assignment = { id: string; missionId: string | null };
type Member = { id: string; displayName: string; email: string; role: Role; volunteerEnabled: boolean };
type Mission = { id: string; volunteers: { id: string; membershipId: string }[] };
type Reply = { text: string; links?: { label: string; href: string }[] };
type Portion = { contribution: Contribution; owner: Participation['organization']; quantity: number; itemId: string; description: string };

const units = (quantity: number, unit: string) => `${quantity} ${unit}`;
const missionLink = (id: string) => [{ label: 'Open mission', href: `/missions/${id}` }];

/** Plays the chapter. Skipped, with a line saying so, where the environment has no agents credentials. */
export async function playSirius(ctx: SiriusContext): Promise<void> {
  const { api, as, world, orgId } = ctx;
  const desk = await SiriusDesk.open(api, await as(world.admin.email));
  if (!desk) return console.log('  skipped: AGENT_SERVICE_TOKEN and AGENT_DELEGATION_SECRET are not set, so the copilot cannot act here');

  const emailOf = (org: string, role: Role) => {
    const found = world.people.find((p) => p.org?.key === org && p.org.role === role);
    if (!found) throw new Error(`No ${role} in ${org}`);
    return found.email;
  };
  const who = (org: string, role: Role) => as(emailOf(org, role));
  /** The organization's last coordinator: another person than `who` where it has two. */
  const secondCoordinator = (org: string) => as(world.people.filter((p) => p.org?.key === org && p.org.role === 'COORDINATOR').at(-1)!.email);
  const orgKey = (id: string) => [...orgId].find(([, value]) => value === id)![0];
  const done = { nudge: 0, chat: 0, suggestion: 0, failed: 0, withdrawn: 0, flags: 0 };

  // ── Shared moves ──

  /** A nudge with one step, approved and sent. */
  async function nudge<T>(session: Session, kind: string, key: string, ask: string, step: Step, text: (body: T) => Reply): Promise<T | null> {
    // A nudge stores the card's title and fields; its warning is shown on the nudge itself.
    const { threadId, actionIds } = await desk!.approveNudge(session, { kind, key, ask, steps: [{ ...step, warning: undefined }] });
    const sent = await desk!.send<T>(session, threadId, actionIds[0]);
    const reply = sent.ok ? text(sent.body) : { text: `That didn't go through: ${sent.reason}.` };
    await desk!.finishNudge(threadId, actionIds, reply.text, reply.links);
    done[sent.ok ? 'nudge' : 'failed']++;
    return sent.ok ? sent.body : null;
  }

  /** A short conversation that ends in a confirm card, confirmed and sent. */
  async function chat<T>(session: Session, ask: string, offer: string, step: Step, text: (body: T) => string) {
    const threadId = await desk!.openChat(session, ask);
    const actionId = await desk!.card(session, threadId, offer, step);
    await desk!.confirm(session, threadId, actionId);
    const sent = await desk!.send<T>(session, threadId, actionId);
    await desk!.say(threadId, 'ASSISTANT', sent.ok ? text(sent.body) : `That didn't go through: ${sent.reason}.`);
    done[sent.ok ? 'chat' : 'failed']++;
    return sent.ok ? sent.body : null;
  }

  const allocation = (org: string, detail: EventDetail, request: FiledRequest, portion: Portion): Step => {
    const own = portion.owner.id === org;
    return {
      tool: 'propose_allocation',
      method: 'POST',
      path: `/organizations/${org}/events/${detail.event.id}/assignments`,
      body: { stockContributionId: portion.contribution.id, itemId: portion.itemId, quantity: String(portion.quantity) },
      title: own ? 'Commit your stock to a request item' : 'Propose stock for a request item',
      fields: [
        ['Event', detail.event.title],
        ['Request', request.title],
        ['Item', portion.description],
        ['From', portion.owner.name],
        ['Stock', `${units(portion.quantity, portion.contribution.inventory.unit)} of ${portion.contribution.inventory.name}`],
      ],
      warning: own ? 'This creates the mission now.' : 'The owning organization still has to accept.',
    };
  };

  /** The organization's active volunteers, as its coordinators list them. */
  const volunteers = async (session: Session, org: string) =>
    (await api.get<{ items: Member[] }>(session, `/organizations/${org}/members?limit=100`)).items.filter((m) => m.volunteerEnabled && m.role === 'STAFF');

  /**
   * An organization's request in its own event, cut to fit stock that is really there: one item its own declared
   * stock can cover and, when a partner has something else to give, a second item for the partner's.
   */
  async function deskRequest(story: DeskStory, used = new Set<string>()) {
    const lead = EVENTS.find((e) => e.key === story.event)!.lead.org;
    const [org, eventId] = [orgId.get(lead)!, ctx.eventId.get(story.event)!];
    const leadCoordinator = await who(lead, 'LEAD_COORDINATOR');
    const coordinator = await who(lead, 'COORDINATOR');
    const detail = await api.get<EventDetail>(leadCoordinator, `/events/${eventId}`);
    const active = detail.participations.filter((p) => p.status === 'ACTIVE');
    const share = (c: Contribution) => Math.max(1, Math.min(40, Math.floor(Number(c.remainingQuantity) * 0.2)));
    const richest = (p: Participation, not?: Contribution) =>
      p.contributions
        .filter((c) => !used.has(c.id) && Number(c.remainingQuantity) >= 5 && (!not || c.inventory.category.id !== not.inventory.category.id || c.inventory.unit !== not.inventory.unit))
        .sort((a, b) => Number(b.remainingQuantity) - Number(a.remainingQuantity))[0];

    const mine = active.find((p) => p.organization.id === org);
    const own = mine && richest(mine);
    if (!mine || !own) return null;
    const partner = active.filter((p) => p.organization.id !== org).map((p) => ({ owner: p.organization, contribution: richest(p, own) })).find((p) => p.contribution);

    const wanted = [own, ...(partner ? [partner.contribution] : [])];
    // Each request of an event asks for something else.
    for (const contribution of wanted) used.add(contribution.id);
    const request = await api.post<FiledRequest>(coordinator, `/events/${eventId}/requests`, {
      title: story.title,
      description: story.description,
      locationId: REQUEST_PLACE[story.place],
      asOrganization: true,
      items: wanted.map((c) => ({ categoryId: c.inventory.category.id, description: `${c.inventory.name} ${story.purpose}`, targetQuantity: String(share(c)), unit: c.inventory.unit })),
    });
    const portion = (contribution: Contribution, owner: Participation['organization'], n: number): Portion => ({ contribution, owner, quantity: share(contribution), itemId: request.items[n].id, description: request.items[n].description });
    return { lead, org, detail, request, leadCoordinator, coordinator, own: portion(own, mine.organization, 0), partner: partner ? portion(partner.contribution, partner.owner, 1) : null };
  }

  type Desk = NonNullable<Awaited<ReturnType<typeof deskRequest>>>;
  const some = (portion: Portion) => units(portion.quantity, portion.contribution.inventory.unit);
  const committedReply = (body: Assignment): Reply => (body.missionId ? { text: 'Committed. Mission ready.', links: missionLink(body.missionId) } : { text: 'Committed.' });

  // ── The moves a desk story is made of ──

  /** A nudge: cover the first item from the organization's own stock, which makes a mission. */
  const commitByNudge = (d: Desk, by: Session, ask = `Cover ${some(d.own)} from your stock at ${d.own.contribution.inventory.location.name}?`) =>
    nudge<Assignment>(by, 'commit-own-stock', d.own.itemId, ask, allocation(d.org, d.detail, d.request, d.own), committedReply);

  /** A chat card: the same, asked for in conversation. */
  const commitByChat = (d: Desk, by: Session) =>
    chat<Assignment>(
      by,
      `Can we cover "${d.request.title}" ourselves?`,
      `Yes for the first item: you declared ${d.own.contribution.inventory.name} for this event and ${some(d.own)} would cover it in full. Shall I commit it?`,
      allocation(d.org, d.detail, d.request, d.own),
      (body) => (body.missionId ? 'Committed. The mission is ready and waiting for a volunteer.' : 'Committed.'),
    );

  /** A nudge: offer a mission to one volunteer. Returns the offer's id. */
  async function offerByNudge(d: Desk, by: Session, missionId: string, volunteer: Member): Promise<string | null> {
    const mission = await nudge<Mission>(
      by,
      'offer-volunteers',
      missionId,
      `Offer this mission to ${volunteer.displayName}?`,
      {
        tool: 'offer_mission',
        method: 'POST',
        path: `/organizations/${d.org}/missions/${missionId}/volunteers`,
        body: { membershipId: volunteer.id },
        title: 'Offer a mission to a volunteer',
        fields: [
          ['Mission', `${d.own.description} for ${d.request.title}`],
          ['Volunteer', volunteer.displayName],
        ],
      },
      () => ({ text: 'Offer sent.', links: missionLink(missionId) }),
    );
    return mission?.volunteers.find((v) => v.membershipId === volunteer.id)?.id ?? null;
  }

  /** A nudge on the volunteer's own phone: they accept the offer, and the mission is under way. */
  const acceptByNudge = async (d: Desk, volunteer: Member, offerId: string, missionId: string) =>
    nudge(
      await as(volunteer.email),
      'answer-volunteer-offer',
      offerId,
      `Take the mission for "${d.request.title}"?`,
      {
        tool: 'answer_volunteer_offer',
        method: 'POST',
        path: `/volunteer-assignments/${offerId}/accept`,
        title: 'Accept a mission',
        fields: [
          ['Mission', `${some(d.own)} of ${d.own.description}`],
          ['For', d.request.title],
          ['Event', d.detail.event.title],
        ],
      },
      () => ({ text: "You're on the mission.", links: missionLink(missionId) }),
    );

  /** A suggestion approved on its page: who to offer a mission to. Approving sends the offers. */
  async function approveVolunteers(d: Desk, by: Session, missionId: string, picked: Member[], reason: string) {
    if (!picked.length) return;
    const load = await Promise.all(picked.map((v) => desk!.activeMissions(v.id)));
    const busy = (n: number) => (n === 0 ? 'no other missions' : `${n} other mission${n === 1 ? '' : 's'}`);
    const suggestion = await desk!.recommend({
      type: 'VOLUNTEER_MATCH',
      eventId: d.detail.event.id,
      itemId: d.own.itemId,
      reviewerOrganizationId: d.org,
      ruleVersion: 'volunteer-v1',
      safeInputSnapshot: { missionId, picked: picked.map((v) => v.id), load, declined: [] },
      proposedAction: { missionId, membershipIds: picked.map((v) => v.id) },
      scoreBreakdown: { candidates: picked.map((v, n) => ({ membershipId: v.id, name: v.displayName, activeMissions: load[n] })) },
      explanation: `Suggests offering it to ${picked.map((v, n) => `${v.displayName} (${busy(load[n])})`).join(' and ')}: the least busy volunteers who haven't declined it.`,
      subjectKey: `mission:${missionId}`,
      announce: false,
    });
    await api.post(by, `/recommendations/${suggestion.id}/approve`, { reason });
    done.suggestion++;
  }

  /** A suggestion approved on its page: a partner's stock for the second item. The owner still decides. */
  async function approvePartnerStock(d: Desk, partner: Portion, reason: string) {
    const km = distanceKm(partner.contribution.inventory.location, d.request.location);
    const left = Number(partner.contribution.remainingQuantity);
    const where = km < 1 ? 'at the same place' : `${g(km)} km away`;
    const suggestion = await desk!.recommend({
      type: 'RESOURCE_MATCH',
      eventId: d.detail.event.id,
      itemId: partner.itemId,
      reviewerOrganizationId: d.org,
      ruleVersion: 'match-v1',
      safeInputSnapshot: { need: partner.quantity, unit: partner.contribution.inventory.unit, urgency: 50, candidates: [{ stockContributionId: partner.contribution.id, left, distanceKm: km }], holders: [] },
      proposedAction: { portions: [{ stockContributionId: partner.contribution.id, itemId: partner.itemId, quantity: String(partner.quantity) }] },
      scoreBreakdown: {
        urgency: 50,
        need: partner.quantity,
        covered: partner.quantity,
        shortfall: 0,
        candidates: [{ stock_id: partner.contribution.id, owner: partner.owner.name, stock_name: partner.contribution.inventory.name, distance_km: km, drain: partner.quantity / left, cost: 0, quantity: partner.quantity, chosen: true }],
      },
      explanation: `Proposes ${some(partner)} from ${partner.owner.name} (${where}, using ${Math.round((partner.quantity / left) * 100)}% of that stock). Urgency 50 favours nearby stock.`,
      announce: false,
    });
    await api.post(d.leadCoordinator, `/recommendations/${suggestion.id}/approve`, { reason });
    done.suggestion++;
  }

  /** A chat card in the partner's own workspace: its coordinator accepts the proposal, which makes a mission. */
  async function partnerAccepts(d: Desk, partner: Portion) {
    const ownerCoordinator = await who(orgKey(partner.owner.id), 'COORDINATOR');
    const waiting = await api.get<{ items: { id: string; item: { id: string } }[] }>(ownerCoordinator, `/organizations/${partner.owner.id}/event-assignments?status=PROPOSED&limit=100`);
    const proposal = waiting.items.find((a) => a.item.id === partner.itemId);
    if (!proposal) return;
    await chat<Assignment>(
      ownerCoordinator,
      `Is anything waiting for us to decide in ${d.detail.event.title}?`,
      `One proposal is waiting: the lead asks for ${some(partner)} of your ${partner.contribution.inventory.name}. You have enough declared. Shall I accept it?`,
      {
        tool: 'decide_proposal',
        method: 'POST',
        path: `/organizations/${partner.owner.id}/event-assignments/${proposal.id}/accept`,
        title: 'Accept a proposal',
        fields: [
          ['Event', d.detail.event.title],
          ['Item', partner.description],
          ['Request', d.request.title],
          ['Your stock', `${some(partner)} of ${partner.contribution.inventory.name}`],
        ],
        warning: 'Accepting takes the stock and creates a mission.',
      },
      () => 'Accepted. The mission is ready for a volunteer.',
    );
  }

  /** A nudge: the lead proposes a partner's stock. The owner decides next. */
  const proposeByNudge = (d: Desk, partner: Portion) =>
    nudge<Assignment>(d.leadCoordinator, 'propose-allocation', partner.itemId, `Propose ${some(partner)} from ${partner.owner.name}?`, allocation(d.org, d.detail, d.request, partner), () => ({ text: 'Proposal sent. The owner decides next.' }));

  /** A nudge approved and then withdrawn: by the time it ran the item was already covered, so nothing was sent. */
  async function withdrawnNudge(d: Desk, by: Session) {
    const { threadId, actionIds } = await desk!.approveNudge(by, { kind: 'commit-own-stock', key: d.own.itemId, ask: `Cover ${some(d.own)} from your own stock?`, steps: [{ ...allocation(d.org, d.detail, d.request, d.own), warning: undefined }] });
    await desk!.finishNudge(threadId, actionIds, 'That item is already covered or closed.');
    done.withdrawn++;
  }

  // ── Kelantan: the demo's main event ──

  async function kelantan() {
    const used = new Set<string>();
    const [first, second, third] = [await deskRequest(KELANTAN_DESKS[0], used), await deskRequest(KELANTAN_DESKS[1], used), await deskRequest(KELANTAN_DESKS[2], used)];
    if (!first) return console.log('  Kelantan: no declared stock left to work with');
    const other = await secondCoordinator(first.lead);
    const team = await volunteers(first.coordinator, first.org);

    // The first request, start to finish: committed and offered by nudges, accepted by the volunteer, then a second
    // commit the backend refuses because the item is already covered.
    const committed = await commitByNudge(first, first.leadCoordinator);
    if (committed?.missionId && team[0]) {
      const offerId = await offerByNudge(first, first.coordinator, committed.missionId, team[0]);
      if (offerId) await acceptByNudge(first, team[0], offerId, committed.missionId);
    }
    await commitByNudge(first, first.leadCoordinator, `Cover ${some(first.own)} from your own stock?`);
    // Its second item: a partner's stock, suggested, approved, and accepted by the partner.
    if (first.partner) {
      await approvePartnerStock(first, first.partner, 'The closest partner stock that still covers it.');
      await partnerAccepts(first, first.partner);
    }

    // The second request: committed from chat, volunteers suggested and approved, a partner's stock proposed.
    if (second) {
      const mission = (await commitByChat(second, other))?.missionId;
      const free = team.slice(1, second.own.contribution.inventory.unit === 'person' ? 2 : 3);
      if (mission) await approveVolunteers(second, second.coordinator, mission, free, 'Both know the school and are free this week.');
      if (second.partner) await proposeByNudge(second, second.partner);
    }

    // The third: committed by a nudge, then called off from chat when the road closed. Last, a nudge withdrawn.
    if (third) {
      const mission = (await commitByNudge(third, other))?.missionId;
      const reason = 'The airport road is closed to trucks until the water drops.';
      if (mission)
        await chat(
          third.leadCoordinator,
          'The airport road is shut to trucks. Call off the checkpoint delivery for now.',
          'I can cancel that mission. The stock goes back to what you declared, and the item is open again for when the road reopens.',
          {
            tool: 'cancel_mission',
            method: 'POST',
            path: `/missions/${mission}/cancel`,
            body: { reason },
            title: 'Cancel a mission',
            fields: [
              ['Mission', `${third.own.description} for ${third.request.title}`],
              ['Reason', reason],
            ],
            warning: "The stock and the need go back as they were. This can't be undone.",
          },
          () => 'Cancelled. The stock is back in what you declared for the event.',
        );
    }
    await withdrawnNudge(first, first.coordinator);

    // A chat card: the lead coordinator invites an organization that is not part of the event yet.
    const spec = EVENTS.find((e) => e.key === 'kelantan')!;
    const inside = new Set([spec.lead.org, ...(spec.participants ?? []).map((p) => p.org)]);
    const invited = ORGANIZATIONS.find((o) => o.review.outcome === 'VERIFIED' && !inside.has(o.key));
    if (invited)
      await chat(
        first.leadCoordinator,
        'Who else could help with shelter for the Kelantan floods?',
        `${invited.name} is verified and is not part of this event yet. I can invite them to take part; they decide whether to join and what stock to declare.`,
        {
          tool: 'invite_participant',
          method: 'POST',
          path: `/events/${first.detail.event.id}/participants`,
          body: { organizationId: orgId.get(invited.key) },
          title: 'Invite an organization to take part',
          fields: [
            ['Event', first.detail.event.title],
            ['Organization', invited.name],
          ],
        },
        () => `Invitation sent to ${invited.name}. It shows in their workspace until they answer.`,
      );
  }

  // ── Terengganu ──

  async function terengganu() {
    const d = await deskRequest(TERENGGANU_DESK);
    if (!d) return console.log('  Terengganu: no declared stock left to work with');
    const mission = (await commitByChat(d, d.leadCoordinator))?.missionId;
    const picked = (await volunteers(d.coordinator, d.org)).slice(0, d.own.contribution.inventory.unit === 'person' ? 1 : 2);
    if (mission) await approveVolunteers(d, d.coordinator, mission, picked, 'Both are free this week.');
    if (d.partner) await proposeByNudge(d, d.partner);
  }

  // ── Housekeeping that belongs to no event ──

  async function general() {
    // A chat card: a coordinator raises the alert level of a stock row.
    const kasih = orgId.get('kasih')!;
    const coordinator = await who('kasih', 'COORDINATOR');
    const rows = (await api.get<{ items: { id: string; name: string; unit: string; availableQuantity: string }[] }>(coordinator, `/organizations/${kasih}/inventory`)).items;
    const row = rows.find((r) => Number(r.availableQuantity) >= 10) ?? rows[0];
    if (row) {
      const alert = String(Math.max(1, Math.round(Number(row.availableQuantity) * 0.25)));
      await chat(
        coordinator,
        `Warn me earlier when ${row.name} runs low.`,
        `${row.name} stands at ${units(Number(row.availableQuantity), row.unit)}. I can set its alert to ${units(Number(alert), row.unit)}, a quarter of what is there now.`,
        { tool: 'update_stock', method: 'PATCH', path: `/organizations/${kasih}/inventory/${row.id}`, body: { lowStockThreshold: alert }, title: 'Update stock', fields: [['Item', row.name], ['Alert at or below', alert]] },
        () => `Done. You will be told when ${row.name} drops to ${units(Number(alert), row.unit)}.`,
      );
    }

    // A chat card: a coordinator adds stock the organization did not hold before.
    const kind = STOCK[NEW_STOCK.kind];
    const org = orgId.get(NEW_STOCK.org)!;
    const adder = await who(NEW_STOCK.org, 'COORDINATOR');
    const site = (await api.get<{ items: { id: string; name: string }[] }>(adder, `/organizations/${org}/sites`)).items.find((s) => s.id === ctx.siteIds.get(NEW_STOCK.org)![0])!;
    if (!ctx.inventory.get(NEW_STOCK.org)?.has(NEW_STOCK.kind))
      await chat(
        adder,
        `A donor dropped off ${NEW_STOCK.quantity} tarpaulin sheets at the depot. Add them to our stock.`,
        `I can add them as a new stock row at ${site.name}, with an alert at ${NEW_STOCK.lowStockAlert}.`,
        {
          tool: 'add_stock',
          method: 'POST',
          path: `/organizations/${org}/inventory`,
          body: { categoryId: CATEGORY[kind.code], locationId: site.id, name: kind.name, unit: kind.unit, availableQuantity: String(NEW_STOCK.quantity), lowStockThreshold: String(NEW_STOCK.lowStockAlert) },
          title: 'Add stock',
          fields: [['Item', kind.name], ['Category', 'Shelter supplies'], ['Quantity', units(NEW_STOCK.quantity, kind.unit)], ['Kept at', site.name], ['Alert at or below', String(NEW_STOCK.lowStockAlert)]],
        },
        () => `Added. ${kind.name} now shows in your inventory; declare some to an event when you want it allocated.`,
      );

    // A chat card: the organization's admin lets a staff member volunteer.
    const admin = await who('kasih', 'ORG_ADMIN');
    const member = (await api.get<{ items: Member[] }>(admin, `/organizations/${kasih}/members?limit=100`)).items.find((m) => m.role === 'STAFF' && !m.volunteerEnabled);
    if (member)
      await chat(
        admin,
        `${member.displayName} has finished the volunteer briefing. Can they take missions now?`,
        `I can mark ${member.displayName} as a volunteer, so coordinators can offer them missions.`,
        { tool: 'change_member', method: 'PATCH', path: `/organizations/${kasih}/members/${member.id}`, body: { volunteerEnabled: true }, title: 'Change a member', fields: [['Member', member.displayName], ['Volunteer', 'yes']] },
        () => `${member.displayName} can be offered missions now.`,
      );
  }

  // ── The system admin ──

  async function platform() {
    const admin = await as(world.admin.email);
    const spec = EVENTS.find((e) => e.lead.outcome === 'accepted' && !e.featured);
    if (!spec) return;
    await chat(
      admin,
      `Put "${spec.title}" on the home page.`,
      'It has its lead and is open, so it can be featured. Fewer than five events are featured now.',
      { tool: 'feature_event', method: 'PUT', path: `/admin/events/${ctx.eventId.get(spec.key)}/featured`, body: { featured: true }, title: 'Feature an event', fields: [['Event', spec.title]] },
      () => 'Featured. It shows in the home page hero now.',
    );
  }

  // ── What waits for a decision ──

  /** Raises a review flag unless one about the same subject is already there (a running agents service got to it first). */
  async function flag(subjectKey: string, eventId: string | null, reviewerOrganizationId: string | null, proposedAction: Record<string, unknown>, hashed: Record<string, unknown>, explanation: string) {
    if (await desk!.raised(subjectKey)) return;
    await desk!.recommend({ type: 'REVIEW_FLAG', eventId, reviewerOrganizationId, ruleVersion: FLAG_RULE_VERSION, safeInputSnapshot: proposedAction, proposedAction, explanation, inputHash: inputHash(hashed), subjectKey });
    done.flags++;
  }

  async function flags() {
    // People who only browse, so neither already has a request the rules would pair with the new one.
    const idle = world.people.filter((p) => !p.org && !p.applicantOf && ![...world.requesters.values()].includes(p.email) && !world.donorTotals.has(p.email));
    const [reposter, asker] = [await as(idle[0].email), await as(idle[1].email)];

    for (const story of DUPLICATES) {
      const eventId = ctx.eventId.get(story.event)!;
      for (const candidate of story.candidates) {
        const original = await desk!.request(ctx.requests[requestKey('event', candidate.request, story.event)]?.id ?? '');
        const item = original?.items.find((i) => i.type !== 'FUNDS');
        const score = original && titleSimilarity(original.title, candidate.title);
        if (!original || original.status !== 'OPEN' || !item || !score || score < TITLE_SIMILARITY) continue;
        const repeat = await api.post<{ id: string }>(reposter, `/events/${eventId}/requests`, {
          title: candidate.title,
          description: story.description,
          locationId: original.locationId,
          asOrganization: false,
          items: [{ categoryId: item.categoryId, description: item.description, targetQuantity: item.targetQuantity.toString(), unit: item.unit }],
        });
        const action = { kind: 'DUPLICATE', requestIds: [original.id, repeat.id], reason: 'similar titles' };
        await flag(
          `dup:${original.id}:${repeat.id}`,
          eventId,
          orgId.get(EVENTS.find((e) => e.key === story.event)!.lead.org)!,
          { ...action, titleSimilarity: score },
          { ...action, titleSimilarity: new PyFloat(score) },
          `'${candidate.title}' may repeat '${original.title}': the same place and kind of need, posted within ${DUPLICATE_WINDOW_HOURS} hours, similar titles (title similarity ${g(score)}).`,
        );
        if (!story.every) break;
      }
    }

    const appeal = await api.post<{ id: string }>(asker, '/appeals', {
      title: LARGE_APPEAL.title,
      description: LARGE_APPEAL.description,
      locationId: REQUEST_PLACE[LARGE_APPEAL.place],
      asOrganization: false,
      items: [{ categoryId: CATEGORY.MONETARY, description: LARGE_APPEAL.item, targetQuantity: LARGE_APPEAL.target, unit: 'TRNSK' }],
    });
    const reasons = suspiciousAppeal(await desk!.appealFacts(appeal.id));
    if (reasons.length) {
      const action = { kind: 'SUSPICIOUS_APPEAL', requestId: appeal.id, reasons };
      await flag(`appeal:${appeal.id}`, null, null, action, action, `The appeal '${LARGE_APPEAL.title}' may need a look: ${reasons.join('; ')}.`);
    }
  }

  try {
    for (const part of [kelantan, terengganu, general, platform, flags]) {
      try {
        await part();
      } catch (error) {
        // One story the backend refuses must not lose the rest of the seed; what did happen stays consistent.
        if (!(error instanceof ApiError)) throw error;
        console.log(`  skipped: ${error.message}`);
      }
    }
  } finally {
    await desk.close();
  }
  console.log(`  history: ${done.nudge} nudges, ${done.chat} chat cards and ${done.suggestion} suggestions carried out, ${done.failed} that did not go through, ${done.withdrawn} withdrawn; ${done.flags} flags waiting`);
}
