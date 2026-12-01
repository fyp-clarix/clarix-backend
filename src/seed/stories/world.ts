// Expands the hand-written stories into the full demo world: every account, membership, stock row and
// donation. Seeded, so the driver and the funding step (separate processes) build the same world.
import { seededRandom, type Random } from '../random.js';
import { STOCK, type StockKey } from './catalogue.js';
import { APPEALS, EVENTS, type Funding, type ItemSpec, type RequestSpec } from './events.js';
import { ORGANIZATIONS, type OrgSpec } from './organizations.js';
import { AVATARS, FIRST_NAMES, LAST_NAMES } from './people.js';

export const SEED = 20261201;

export type Role = 'ORG_ADMIN' | 'LEAD_COORDINATOR' | 'COORDINATOR' | 'STAFF';

export type Person = {
  email: string;
  displayName: string;
  avatar: string | null;
  /** Their organization: for an ORG_ADMIN of a verified org, the org they applied for. */
  org?: { key: string; role: Role; volunteer: boolean };
  /** Applicant of a pending or rejected organization. */
  applicantOf?: string;
};

export type StockRow = { org: string; kind: StockKey; quantity: number; lowStockThreshold: number | null };

/** Where a funds item lives: an event request or an appeal, by position in the story files. */
export type FundsRef = { scope: 'event'; event: string; request: number; item: number } | { scope: 'appeal'; request: number; item: number };
export type DonationPlan = { donor: string; ref: FundsRef; amount: string };

export type World = {
  admin: Person;
  people: Person[];
  /** Who files each member request; by "event:<key>:<index>" or "appeal:<index>". */
  requesters: Map<string, string>;
  stock: StockRow[];
  donations: DonationPlan[];
  /** USDC each donor needs, summed from their donations. */
  donorTotals: Map<string, number>;
};

export const requestKey = (scope: 'event' | 'appeal', index: number, event?: string) => (scope === 'event' ? `event:${event}:${index}` : `appeal:${index}`);

export function buildWorld(): World {
  const random = seededRandom(SEED);
  const emails = new Set<string>();
  const people: Person[] = [];
  const avatar = () => (random.chance(0.65) ? random.pick(AVATARS) : null);

  // <firstname>@example.com, with a number when the name is already taken.
  const person = (extra: Partial<Person> = {}): Person => {
    const first = random.pick(FIRST_NAMES);
    const base = first.toLowerCase();
    let email = `${base}@example.com`;
    for (let n = 2; emails.has(email); n++) email = `${base}${n}@example.com`;
    emails.add(email);
    const created = { email, displayName: `${first} ${random.pick(LAST_NAMES)}`, avatar: avatar(), ...extra };
    people.push(created);
    return created;
  };

  emails.add('admin@example.com');
  const admin: Person = { email: 'admin@example.com', displayName: 'Clarix Admin', avatar: 'avatar-mountain' };

  // Organizations: the applicant becomes ORG_ADMIN; then one lead coordinator, coordinators and staff.
  for (const org of ORGANIZATIONS) {
    if (org.review.outcome !== 'VERIFIED') {
      person({ applicantOf: org.key });
      continue;
    }
    person({ org: { key: org.key, role: 'ORG_ADMIN', volunteer: false } });
    person({ org: { key: org.key, role: 'LEAD_COORDINATOR', volunteer: false } });
    for (let i = 0; i < (org.coordinators ?? 1); i++) person({ org: { key: org.key, role: 'COORDINATOR', volunteer: random.chance(0.3) } });
    const staff = org.staff ?? 3;
    // At least two volunteers per organization, so missions can be offered.
    for (let i = 0; i < staff; i++) person({ org: { key: org.key, role: 'STAFF', volunteer: i < 2 || random.chance(0.5) } });
  }

  // Private people: requesters, donors, and a few who only browse.
  const memberRequests: string[] = [];
  for (const event of EVENTS) event.requests?.forEach((r, i) => r.by === 'member' && memberRequests.push(requestKey('event', i, event.key)));
  APPEALS.forEach((r, i) => r.by === 'member' && memberRequests.push(requestKey('appeal', i)));

  const requesterPool = Array.from({ length: 16 }, () => person());
  const requesters = new Map<string, string>();
  memberRequests.forEach((key, i) => requesters.set(key, requesterPool[i % requesterPool.length].email));

  const donors = Array.from({ length: 18 }, () => person());
  for (let i = 0; i < 12; i++) person();

  const stock = ORGANIZATIONS.flatMap((org) => stockFor(org, random));
  const donations = planDonations(random, donors.map((d) => d.email), requesters);
  const donorTotals = new Map<string, number>();
  for (const d of donations) donorTotals.set(d.donor, round((donorTotals.get(d.donor) ?? 0) + Number(d.amount)));

  return { admin, people, requesters, stock, donations, donorTotals };
}

function stockFor(org: OrgSpec, random: Random): StockRow[] {
  return (org.stock ?? []).map((kind) => {
    const [min, max] = STOCK[kind].quantity;
    const quantity = random.int(min, max);
    // About a third of rows carry a low-stock alert; some are set high enough to trip after contributions.
    const lowStockThreshold = random.chance(0.35) ? Math.round(quantity * (random.chance(0.5) ? 0.3 : 0.7)) : null;
    return { org: org.key, kind, quantity, lowStockThreshold };
  });
}

const FILL: Record<Funding, [number, number]> = { met: [1, 1], most: [0.6, 0.85], some: [0.2, 0.45], none: [0, 0] };

/** Small donations (0.1–0.8 USDC) adding up to each funds item's planned share; never from the item's own requester. */
function planDonations(random: Random, donors: string[], requesters: Map<string, string>): DonationPlan[] {
  const plans: DonationPlan[] = [];
  const add = (ref: FundsRef, item: Extract<ItemSpec, { code: 'MONETARY' }>, requester: string | undefined) => {
    const [low, high] = FILL[item.funding];
    let left = round(Number(item.target) * (low + random.next() * (high - low)));
    const eligible = donors.filter((d) => d !== requester);
    while (left > 0) {
      const amount = left <= 0.8 ? left : round(0.1 + random.int(0, 7) / 10);
      plans.push({ donor: random.pick(eligible), ref, amount: amount.toFixed(2) });
      left = round(left - amount);
    }
  };
  const visit = (requests: RequestSpec[], scope: 'event' | 'appeal', event?: string) =>
    requests.forEach((request, r) =>
      request.items.forEach((item, i) => {
        if (item.code !== 'MONETARY') return;
        const ref: FundsRef = scope === 'event' ? { scope, event: event!, request: r, item: i } : { scope, request: r, item: i };
        add(ref, item, request.by === 'member' ? requesters.get(requestKey(scope, r, event)) : undefined);
      }),
    );
  for (const event of EVENTS) visit(event.requests ?? [], 'event', event.key);
  visit(APPEALS, 'appeal');
  return random.shuffle(plans);
}

const round = (n: number) => Math.round(n * 100) / 100;
