// The Sirius chapter (2026-12-16): what the copilot did after people approved it, and what waits for a decision.
// Invented like the rest of the demo: no real person, organization or disaster. The driver fills in the names and
// quantities from the world it has just built (src/seed/sirius.ts).
import type { RequestPlace } from './catalogue.js';

/** A request an organization files for itself, which its own stock and a partner's then cover. */
export type DeskStory = {
  event: string;
  title: string;
  description: string;
  /** A place where the filing coordinator has no other request, so the duplicate rule sees nothing in it. */
  place: RequestPlace;
  /** What the items are for, after the stock's name: "Bottled water 1.5 L for the late arrivals". */
  purpose: string;
};

/** The demo's main event and organization (Kelantan, led by Kasih Monsun) get three such requests, so its Agent
 *  history has every way of approving and every outcome. Each sits at its own place: two requests by one account at
 *  one place would be flagged as a duplicate. */
export const KELANTAN_DESKS: DeskStory[] = [
  {
    event: 'kelantan',
    title: 'Supplies for late arrivals at the Kuala Krai transit hall',
    description: 'Forty more people reached the transit hall overnight after the upstream villages were cleared. The hall has floor space but nothing set aside for them yet.',
    place: 'kualaKrai',
    purpose: 'for the late arrivals',
  },
  {
    event: 'kelantan',
    title: 'Restocking the Pasir Mas school relief room',
    description: 'The school reopens as a relief room for the streets behind it. Its store was emptied during the first week.',
    place: 'pasirMas',
    purpose: 'for the school relief room',
  },
  {
    event: 'kelantan',
    title: 'Supplies for the airport road checkpoint teams',
    description: 'The teams guiding traffic around the flooded stretch work twelve-hour shifts and have nothing on site.',
    place: 'kbAirport',
    purpose: 'for the checkpoint teams',
  },
];

export const TERENGGANU_DESK: DeskStory = {
  event: 'terengganu',
  title: 'Supplies for the Seberang Takir jetty crews',
  description: 'The crews repairing the jetty work through the tide windows and cannot leave the site. They need supplies brought to them for the next three days.',
  place: 'seberangTakir',
  purpose: 'for the jetty crews',
};

/**
 * A member posts again what someone already asked for: the duplicate the review flags are for. `request` is the
 * position of the original in the event's story; the first one still open is used, or with `every` each of them. Each title shares at least 60%
 * of its words with the original, which is what flags-v1 looks for.
 */
export const DUPLICATES: { event: string; every?: boolean; candidates: { request: number; title: string }[]; description: string }[] = [
  {
    event: 'kelantan',
    every: true,
    description: 'Posting this again in case the first request was missed. The need is the same as before.',
    candidates: [
      { request: 4, title: 'Hygiene kits needed for the women’s section' },
      { request: 6, title: 'Cleanup crew needed for the primary school' },
    ],
  },
  {
    event: 'terengganu',
    description: 'Nobody has come yet, so I am asking again for the same relief point.',
    candidates: [
      { request: 0, title: 'Clean drinking water for the fishing village relief point' },
      { request: 2, title: 'Hot food for the night shift at the relief point' },
    ],
  },
];

/** An appeal asking for far more than any other, with little said about why: the suspicious-appeal flag. */
export const LARGE_APPEAL = {
  title: 'Cash to rebuild after the flood',
  description: 'We lost everything in the flood and need money quickly to rebuild. Details can be shared later.',
  place: 'kotaBharu' as RequestPlace,
  item: 'Rebuilding costs',
  target: '25',
};

/** Stock the organization does not hold yet, added through a chat card. */
export const NEW_STOCK = { org: 'pantai', kind: 'tarpaulin', quantity: 120, lowStockAlert: 30 } as const;
