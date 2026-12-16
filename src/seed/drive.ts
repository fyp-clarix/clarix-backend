// Plays the demo stories through the running backend's API, signing in as each person, so every row is
// made by the real business rules (activity log, notifications, quantities, wallets, anchoring).
//
// Usage (backend running; after npm run db:seed:reset):
//   npm run db:seed:drive               accounts, organizations, stock, events, requests, appeals, missions, and
//                                       the copilot's history and review flags (src/seed/sirius.ts)
//   npm run db:seed:donate              the planned donations (after npm run db:seed:fund)
// Env: SEED_API_URL (default http://localhost:<PORT>/api/v1), SEED_PASSWORD (default password1234),
// ADMIN_BOOTSTRAP_TOKEN; for the copilot's chapter also AGENT_SERVICE_TOKEN, AGENT_DELEGATION_SECRET and DATABASE_URL
// (the database behind that API), without which the chapter is skipped. Ids for the donation step are kept in var/seed/state.json (git-ignored).
import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { ApiClient, ApiError, type Session } from './api-client.js';
import { eventCover, illustration, logo, proofPhoto } from './images.js';
import { seededRandom } from './random.js';
import { playSirius } from './sirius.js';
import { CATEGORY, REQUEST_PLACE, STOCK, type StockKey } from './stories/catalogue.js';
import { APPEALS, EVENTS, type ItemSpec, type RequestSpec } from './stories/events.js';
import { ORGANIZATIONS } from './stories/organizations.js';
import { buildWorld, requestKey, SEED, type FundsRef, type Person, type Role } from './stories/world.js';
import { refuseProduction, run, SEED_PASSWORD_DEFAULT } from './context.js';

const STATE_FILE = new URL('../../var/seed/state.json', import.meta.url);
type State = { requests: Record<string, { id: string; items: string[] }> };

const password = process.env.SEED_PASSWORD || SEED_PASSWORD_DEFAULT;
const api = new ApiClient(
  process.env.SEED_API_URL ?? `http://localhost:${process.env.PORT ?? 3000}/api/v1`,
  (process.env.FRONTEND_ORIGINS ?? 'http://localhost:3001').split(',')[0].trim(),
);
const world = buildWorld();
// A second stream for driver choices, so changing the story files does not reshuffle who is who.
const random = seededRandom(SEED + 1);

const sessions = new Map<string, Promise<Session>>();
const as = (email: string) => {
  if (!sessions.has(email)) sessions.set(email, api.login(email, password));
  return sessions.get(email)!;
};

const step = (message: string) => console.log(`\n▸ ${message}`);
const quiet = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ApiError) {
      console.log(`  skipped: ${error.message}`);
      return null;
    }
    throw error;
  }
};

/** Runs `work` over `items` with at most `limit` in flight. */
async function pool<T>(items: T[], limit: number, work: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      await work(items[index], index);
    }
  }));
}

// ── Who is who ──
const orgPeople = (key: string, role?: Role) => world.people.filter((p) => p.org?.key === key && (!role || p.org.role === role));
const one = (key: string, role: Role) => {
  const found = orgPeople(key, role)[0];
  if (!found) throw new Error(`No ${role} in ${key}`);
  return found.email;
};
const orgSpec = (key: string) => ORGANIZATIONS.find((o) => o.key === key)!;

const orgId = new Map<string, string>();
/** Each verified organization's own site ids, in the order its story declares them. */
const siteIds = new Map<string, string[]>();
const membershipId = new Map<string, string>();
const inventory = new Map<string, Map<StockKey, string>>();
const eventId = new Map<string, string>();

run(async () => {
  refuseProduction();
  if (process.argv.includes('--donations')) return donate();

  const started = Date.now();
  await accounts();
  await organizations();
  await stock();
  const state: State = { requests: {} };
  for (const event of EVENTS) await playEvent(event, state);
  await appeals(state);
  await finishingTouches();
  // Last, so the stories above come out the same whether or not the copilot's chapter runs.
  step('Sirius: what the copilot did after approval, and what waits for a decision');
  await playSirius({ api, as, world, orgId, siteIds, eventId, inventory, requests: state.requests });

  await mkdir(new URL('.', STATE_FILE), { recursive: true });
  await writeFile(STATE_FILE, JSON.stringify(state, null, 2));
  console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)} s with ${api.calls.total} API calls.`);
  console.log(`Every account signs in with the password "${password}". Try admin@example.com, or:`);
  for (const key of ['kasih', 'pantai', 'teratai']) {
    console.log(`  ${orgSpec(key).name}: ${one(key, 'ORG_ADMIN')} (admin), ${one(key, 'LEAD_COORDINATOR')} (lead coordinator), ${orgPeople(key, 'STAFF')[0].email} (volunteer)`);
  }
  console.log(`  A donor: ${[...world.donorTotals.keys()][0]}   A requester: ${[...world.requesters.values()][0]}`);
  console.log('Next: npm run db:seed:fund, then npm run db:seed:donate.');
});

async function accounts() {
  step('Accounts');
  try {
    await api.post(null, '/auth/bootstrap-admin', { email: world.admin.email, password, displayName: world.admin.displayName, token: process.env.ADMIN_BOOTSTRAP_TOKEN });
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) throw new Error('This database already has an administrator: run npm run db:seed:reset first');
    throw error;
  }
  await pool([world.admin, ...world.people], 6, async (person: Person) => {
    if (person !== world.admin) await api.post(null, '/auth/register', { email: person.email, password, displayName: person.displayName });
    if (person.avatar) await api.upload(await as(person.email), 'PUT', '/auth/me/avatar', 'file', [await illustration(person.avatar)]);
  });
  console.log(`  ${world.people.length + 1} accounts, ${world.people.filter((p) => p.avatar).length} with a picture`);
}

async function organizations() {
  step('Organizations, reviews and members');
  const admin = await as(world.admin.email);
  for (const [index, spec] of ORGANIZATIONS.entries()) {
    const applicant = spec.review.outcome === 'VERIFIED' ? one(spec.key, 'ORG_ADMIN') : world.people.find((p) => p.applicantOf === spec.key)!.email;
    const applied = await api.post<{ id: string }>(await as(applicant), '/organizations', {
      name: spec.name,
      type: spec.type,
      verificationEvidenceRef: `${spec.key}-registration-certificate.pdf`,
      sites: spec.sites,
    });
    orgId.set(spec.key, applied.id);
    if (spec.review.outcome === 'PENDING') continue;
    await api.post(admin, `/admin/organizations/${applied.id}/${spec.review.outcome === 'VERIFIED' ? 'approve' : 'reject'}`, { reason: spec.review.reason });
    if (spec.review.outcome !== 'VERIFIED') continue;

    // Signing in again picks up the new ORG_ADMIN membership in the session.
    sessions.delete(applicant);
    const orgAdmin = await as(applicant);
    await api.upload(orgAdmin, 'PUT', `/organizations/${applied.id}/logo`, 'file', [await logo(index, spec.palette!)]);
    // The API lists sites by name; keep the story's order, so the first declared site holds most of the stock.
    const sites = await api.get<{ items: { id: string; name: string }[] }>(orgAdmin, `/organizations/${applied.id}/sites`);
    siteIds.set(spec.key, spec.sites.map((declared) => sites.items.find((s) => s.name === declared.name)!.id));
    for (const member of orgPeople(spec.key).filter((p) => p.org!.role !== 'ORG_ADMIN')) {
      const added = await api.post<{ id: string }>(orgAdmin, `/organizations/${applied.id}/members`, { email: member.email, role: member.org!.role });
      membershipId.set(member.email, added.id);
      if (member.org!.volunteer) await api.patch(orgAdmin, `/organizations/${applied.id}/members/${added.id}`, { volunteerEnabled: true });
    }
  }
  console.log(`  ${ORGANIZATIONS.length} applications: ${ORGANIZATIONS.filter((o) => o.review.outcome === 'VERIFIED').length} verified, the rest pending or rejected`);
}

async function stock() {
  step('Inventory');
  let rows = 0;
  const perOrg = new Map<string, number>();
  for (const row of world.stock) {
    const kind = STOCK[row.kind];
    const id = orgId.get(row.org)!;
    // Spread over the organization's sites: every third row goes to a second site, when it has one.
    const sites = siteIds.get(row.org)!;
    const n = perOrg.get(row.org) ?? 0;
    perOrg.set(row.org, n + 1);
    const locationId = sites[n % 3 === 2 && sites.length > 1 ? 1 : 0];
    const coordinator = await as(one(row.org, 'COORDINATOR'));
    const created = await api.post<{ id: string }>(coordinator, `/organizations/${id}/inventory`, {
      categoryId: CATEGORY[kind.code],
      locationId,
      name: kind.name,
      unit: kind.unit,
      availableQuantity: String(row.quantity),
      ...(row.lowStockThreshold !== null && { lowStockThreshold: String(row.lowStockThreshold) }),
    });
    await api.upload(coordinator, 'PUT', `/organizations/${id}/inventory/${created.id}/image`, 'file', [await illustration(kind.image)]);
    if (!inventory.has(row.org)) inventory.set(row.org, new Map());
    inventory.get(row.org)!.set(row.kind, created.id);
    rows++;
  }
  console.log(`  ${rows} stock rows with pictures`);
}

// What each stock row still holds after earlier events took their share.
const available = new Map<string, number>();

/** Part of an organization's stock, declared when it accepts an event invitation. */
function contributions(org: string) {
  const rows = world.stock.filter((s) => s.org === org);
  const declared = [];
  for (const row of random.sample(rows, Math.max(2, Math.ceil(rows.length * 0.7)))) {
    const inventoryId = inventory.get(org)!.get(row.kind)!;
    const left = available.get(inventoryId) ?? row.quantity;
    const quantity = Math.floor(left * (0.3 + random.next() * 0.35));
    if (quantity < 1) continue;
    available.set(inventoryId, left - quantity);
    declared.push({ inventoryId, quantity: String(quantity) });
  }
  return declared;
}

type EventDetail = {
  participations: {
    organization: { id: string };
    contributions: { id: string; remainingQuantity: string; inventory: { unit: string; category: { code: string } } }[];
  }[];
};

async function playEvent(event: (typeof EVENTS)[number], state: State) {
  step(`Event: ${event.title}`);
  const admin = await as(world.admin.email);
  const created = await api.post<{ id: string }>(admin, '/admin/events', { title: event.title, description: event.description });
  eventId.set(event.key, created.id);
  await api.upload(admin, 'PUT', `/admin/events/${created.id}/cover`, 'file', [await eventCover(event)]);

  const invite = (org: string) => api.post<{ id: string }>(admin, `/admin/events/${created.id}/lead-invitation`, { organizationId: orgId.get(org) });
  const leadInvitation = await invite(event.lead.org);
  const leadCoordinator = await as(one(event.lead.org, 'LEAD_COORDINATOR'));
  const answer = (org: string, participationId: string, outcome: 'accept' | 'decline', session: Session) =>
    api.post(session, `/organizations/${orgId.get(org)}/participations/${participationId}/${outcome}`, outcome === 'accept' ? { contributions: contributions(org) } : {});

  if (event.lead.outcome === 'pending') return console.log('  waiting for its lead');
  if (event.lead.outcome === 'declined') {
    await answer(event.lead.org, leadInvitation.id, 'decline', leadCoordinator);
    await invite(event.lead.reinvite);
    return console.log(`  ${event.lead.org} declined to lead; ${event.lead.reinvite} invited instead`);
  }
  await answer(event.lead.org, leadInvitation.id, 'accept', leadCoordinator);

  for (const participant of event.participants ?? []) {
    const invited = await api.post<{ id: string }>(leadCoordinator, `/events/${created.id}/participants`, { organizationId: orgId.get(participant.org) });
    if (participant.outcome === 'pending') continue;
    await answer(participant.org, invited.id, participant.outcome === 'accepted' ? 'accept' : 'decline', await as(one(participant.org, 'ORG_ADMIN')));
  }
  if (event.featured) await api.put(admin, `/admin/events/${created.id}/featured`, { featured: true });

  // Requests, then the lead allocates declared stock to them.
  const goods: { requestId: string; itemId: string; spec: Extract<ItemSpec, { unit: string }> }[] = [];
  for (const [index, request] of (event.requests ?? []).entries()) {
    const key = requestKey('event', index, event.key);
    const created_ = await fileRequest(`/events/${created.id}/requests`, request, key);
    state.requests[key] = created_;
    request.items.forEach((item, i) => item.code !== 'MONETARY' && goods.push({ requestId: created_.id, itemId: created_.items[i], spec: item }));
  }
  console.log(`  ${event.requests?.length ?? 0} requests`);
  await allocate(event, created.id, leadCoordinator, goods);
}

async function fileRequest(path: string, request: RequestSpec, key: string) {
  const requester = request.by === 'member' ? world.requesters.get(key)! : one(request.by, 'COORDINATOR');
  const created = await api.post<{ id: string; items: { id: string }[] }>(await as(requester), path, {
    title: request.title,
    description: request.description,
    locationId: REQUEST_PLACE[request.place],
    asOrganization: request.by !== 'member',
    items: request.items.map((item) =>
      item.code === 'MONETARY'
        ? { categoryId: CATEGORY.MONETARY, description: item.description, targetQuantity: item.target, unit: 'TRNSK' }
        : { categoryId: CATEGORY[item.code], description: item.description, targetQuantity: String(item.target), unit: item.unit },
    ),
  });
  return { id: created.id, items: created.items.map((i) => i.id) };
}

async function allocate(event: (typeof EVENTS)[number], eventId: string, lead: Session, goods: { requestId: string; itemId: string; spec: Extract<ItemSpec, { unit: string }> }[]) {
  const leadOrg = orgId.get(event.lead.org)!;
  const detail = await api.get<EventDetail>(lead, `/events/${eventId}`);
  const pool_ = detail.participations.flatMap((p) =>
    p.contributions.map((c) => ({ id: c.id, owner: p.organization.id, code: c.inventory.category.code, unit: c.inventory.unit, left: Number(c.remainingQuantity) })),
  );
  const ownerKey = (id: string) => [...orgId].find(([, value]) => value === id)![0];

  const missions: { id: string; owner: string }[] = [];
  let proposed = 0;
  let shortages = 0;
  for (const { itemId, spec } of goods) {
    let need = Math.round(spec.target * (0.5 + random.next() * 0.5));
    const sources = random.shuffle(pool_.filter((c) => c.code === spec.code && c.unit === spec.unit && c.left > 0));
    if (!sources.length) shortages++;
    for (const source of sources.slice(0, 2)) {
      if (need <= 0) break;
      const quantity = Math.min(need, Math.floor(source.left), sources.length > 1 ? Math.ceil(need * 0.6) : need);
      if (quantity <= 0) continue;
      const assignment = await quiet(() => api.post<{ id: string; missionId: string | null }>(lead, `/organizations/${leadOrg}/events/${eventId}/assignments`, { stockContributionId: source.id, itemId, quantity: String(quantity) }));
      if (!assignment) continue;
      proposed++;

      const owner = ownerKey(source.owner);
      // The lead's own stock is committed at once, with its mission (2026-12-14): there is no owner decision to play.
      if (assignment.missionId) {
        source.left -= quantity;
        need -= quantity;
        missions.push({ id: assignment.missionId, owner });
        continue;
      }
      const roll = random.next();
      if (roll < 0.08) {
        await api.post(lead, `/organizations/${leadOrg}/events/${eventId}/assignments/${assignment.id}/withdraw`);
        continue;
      }
      if (roll > 0.95) continue; // left for the owner to decide
      const decider = await as(one(owner, 'COORDINATOR'));
      if (roll < 0.18) {
        await api.post(decider, `/organizations/${source.owner}/event-assignments/${assignment.id}/reject`);
        continue;
      }
      const accepted = await api.post<{ missionId: string }>(decider, `/organizations/${source.owner}/event-assignments/${assignment.id}/accept`);
      source.left -= quantity;
      need -= quantity;
      missions.push({ id: accepted.missionId, owner });
    }
  }
  console.log(`  ${proposed} portions proposed, ${missions.length} accepted, ${shortages} items with no matching stock`);
  await runMissions(event, missions, lead);
}

async function runMissions(event: (typeof EVENTS)[number], missions: { id: string; owner: string }[], lead: Session) {
  let completed = 0;
  let photo = 0;
  for (const mission of missions) {
    const owner = orgId.get(mission.owner)!;
    const coordinator = await as(one(mission.owner, 'COORDINATOR'));
    const volunteers = random.shuffle(orgPeople(mission.owner).filter((p) => p.org!.volunteer && membershipId.has(p.email)));
    const roll = random.next();

    if (roll < 0.07) {
      await api.post(lead, `/missions/${mission.id}/cancel`, { reason: random.pick(CANCEL_REASONS) });
      continue;
    }
    if (roll > 0.92 || !volunteers.length) continue; // still open, nobody offered yet

    // One volunteer accepts; sometimes another declines first.
    if (volunteers.length > 1 && random.chance(0.25)) {
      const offered = await offer(owner, mission.id, coordinator, volunteers[1].email);
      if (offered) await api.post(await as(volunteers[1].email), `/volunteer-assignments/${offered}/decline`);
    }
    const offerId = await offer(owner, mission.id, coordinator, volunteers[0].email);
    if (!offerId || random.chance(0.1)) continue; // offered, not answered yet
    const volunteer = await as(volunteers[0].email);
    await api.post(volunteer, `/volunteer-assignments/${offerId}/accept`);

    if (random.next() < (event.completion ?? 0.4)) {
      const photos = await Promise.all(Array.from({ length: random.int(1, 3) }, () => proofPhoto(photo++)));
      await api.upload(volunteer, 'POST', `/missions/${mission.id}/completion`, 'photos', photos);
      completed++;
    }
  }
  console.log(`  ${missions.length} missions: ${completed} completed with photos`);
}

async function offer(orgIdValue: string, missionId: string, coordinator: Session, volunteerEmail: string): Promise<string | null> {
  const mission = await quiet(() =>
    api.post<{ volunteers: { id: string; membershipId: string }[] }>(coordinator, `/organizations/${orgIdValue}/missions/${missionId}/volunteers`, { membershipId: membershipId.get(volunteerEmail) }),
  );
  return mission?.volunteers.find((v) => v.membershipId === membershipId.get(volunteerEmail))?.id ?? null;
}

const CANCEL_REASONS = [
  'The road to the relief point is closed by flooding.',
  'The truck assigned to this portion broke down.',
  'Another organization delivered the same items first.',
  'The relief point moved to a different hall.',
];

async function appeals(state: State) {
  step('Appeals');
  for (const [index, appeal] of APPEALS.entries()) {
    const key = requestKey('appeal', index);
    state.requests[key] = await fileRequest('/appeals', appeal, key);
  }
  console.log(`  ${APPEALS.length} appeals`);
}

async function finishingTouches() {
  step('Edits, staff changes, notifications and account reviews');
  // A requester adds an item and sharpens the title after posting.
  const first = await as(world.requesters.get(requestKey('event', 0, 'kelantan'))!);
  const mine = (await api.get<{ items: { id: string; event: unknown }[] }>(first, '/requests/mine')).items.find((r) => r.event);
  if (mine) {
    await quiet(() => api.post(first, `/requests/${mine.id}/items`, { categoryId: CATEGORY.FOOD, description: 'Infant formula packs', targetQuantity: '30', unit: 'pack' }));
    await quiet(() => api.patch(first, `/requests/${mine.id}`, { title: 'Food packs and infant formula for families at the stadium evacuation centre' }));
  }

  // Staff changes: a promotion and a volunteer who left.
  const rimbaAdmin = await as(one('rimba', 'ORG_ADMIN'));
  const promoted = orgPeople('rimba', 'STAFF').at(-1)!;
  await api.patch(rimbaAdmin, `/organizations/${orgId.get('rimba')}/members/${membershipId.get(promoted.email)}`, { role: 'COORDINATOR' });
  const kasihAdmin = await as(one('kasih', 'ORG_ADMIN'));
  const leaving = orgPeople('kasih', 'STAFF').filter((p) => !p.org!.volunteer).at(-1) ?? orgPeople('kasih', 'STAFF').at(-1)!;
  await quiet(() => api.post(kasihAdmin, `/organizations/${orgId.get('kasih')}/members/${membershipId.get(leaving.email)}/deactivate`));

  // About half of the people have read their notifications.
  let read = 0;
  await pool(random.sample(world.people, Math.round(world.people.length * 0.5)), 6, async (person) => {
    const session = await as(person.email);
    if (random.chance(0.6)) await api.post(session, '/notifications/read-all');
    else {
      const list = await api.get<{ items: { id: string }[] }>(session, '/notifications?limit=5');
      if (list.items[0]) await api.post(session, `/notifications/${list.items[0].id}/read`);
    }
    read++;
  });

  // The admin suspends one account and reactivates another after a review.
  const admin = await as(world.admin.email);
  const browsers = world.people.filter((p) => !p.org && !p.applicantOf && ![...world.requesters.values()].includes(p.email) && !world.donorTotals.has(p.email));
  const [suspended, reviewed] = [browsers.at(-1)!, browsers.at(-2)!];
  for (const who of [suspended, reviewed]) await api.post(admin, `/admin/accounts/${(await as(who.email)).accountId}/suspend`);
  await api.post(admin, `/admin/accounts/${(await as(reviewed.email)).accountId}/reactivate`);
  console.log(`  ${read} people read notifications; ${suspended.email} is suspended`);
}

async function donate() {
  step('Donations (real Sepolia USDC transfers)');
  const state = JSON.parse(await readFile(STATE_FILE, 'utf8')) as State;
  const target = (ref: FundsRef) => state.requests[ref.scope === 'event' ? requestKey('event', ref.request, ref.event) : requestKey('appeal', ref.request)];

  const byDonor = new Map<string, typeof world.donations>();
  for (const d of world.donations) byDonor.set(d.donor, [...(byDonor.get(d.donor) ?? []), d]);

  let done = 0;
  let failed = 0;
  // Donors in parallel, each donor's own donations in order (one wallet, one nonce sequence).
  await pool([...byDonor], 4, async ([donor, plans]) => {
    const session = await as(donor);
    for (const plan of plans) {
      const request = target(plan.ref);
      const path = `/requests/${request.id}/items/${request.items[plan.ref.item]}/donations`;
      // One retry: a gas top-up can fail once if another process used the gas wallet in between.
      let result = await quiet(() => api.post<{ status: string }>(session, path, { amount: plan.amount }));
      if (!result) result = await quiet(() => api.post<{ status: string }>(session, path, { amount: plan.amount }));
      if (result) done++;
      else failed++;
      console.log(`  ${done + failed}/${world.donations.length} ${plan.amount} USDC from ${donor}: ${result?.status ?? 'failed'}`);
    }
  });
  console.log(`  ${done} donations sent, ${failed} failed`);
}
