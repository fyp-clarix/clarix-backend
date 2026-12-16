// What the seed needs of the agents service's review-flag rules (clarix-agents rules/flags.py and
// graphs/background/flags.py, flags-v1), so a flag the seed raises is the very one the agents would raise: the same
// subject key, wording and input hash. The agents then leave it alone instead of replacing it, which would leave a
// stale copy behind. Keep the two in step.
import { createHash } from 'node:crypto';

const STOP = new Set(['a', 'an', 'the', 'for', 'of', 'to', 'and', 'at', 'in', 'on', 'our', 'my', 'from', 'with']);

export const FLAG_RULE_VERSION = 'flags-v1';
export const TITLE_SIMILARITY = 0.6;
export const DUPLICATE_WINDOW_HOURS = 72;
const NEW_ACCOUNT_HOURS = 24;
const TARGET_FACTOR = 5;
const APPEALS_PER_DAY = 3;

const words = (title: string) => new Set((title.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((word) => !STOP.has(word)));

/** Jaccard similarity of two titles' words, to two places as the rule rounds it; null on a rounding tie (Python
 *  rounds half to even, JavaScript half up), where the two would disagree. */
export function titleSimilarity(a: string, b: string): number | null {
  const [wa, wb] = [words(a), words(b)];
  if (!wa.size || !wb.size) return 0;
  const shared = [...wa].filter((word) => wb.has(word)).length;
  const hundredths = (shared / (wa.size + wb.size - shared)) * 100;
  if (Math.abs(hundredths - Math.floor(hundredths) - 0.5) < 1e-9) return null;
  return Math.round(hundredths) / 100;
}

/** Python's `{:g}` for the everyday numbers the rules print: six significant digits, no trailing zeros. */
export const g = (n: number) => String(Number(n.toPrecision(6)));

export type AppealFacts = { title: string; target: number; accountAgeHours: number; usualTarget: number | null; appealsByAccountLastDay: number };

/** The reasons to look at an appeal, or [] when it would not be flagged. */
export function suspiciousAppeal(a: AppealFacts): string[] {
  const reasons: string[] = [];
  let large = false;
  if (a.accountAgeHours < NEW_ACCOUNT_HOURS) reasons.push('posted by an account under a day old');
  if (a.usualTarget && a.target > TARGET_FACTOR * a.usualTarget) {
    large = true;
    reasons.push(`asks for ${g(a.target)} USDC, over ${TARGET_FACTOR} times the usual ${g(a.usualTarget)}`);
  }
  if (a.appealsByAccountLastDay >= APPEALS_PER_DAY) reasons.push(`${a.appealsByAccountLastDay} appeals from the same account in a day`);
  return large || reasons.length >= 2 ? reasons : [];
}

/** A number Python holds as a float, which it writes with a decimal point even when whole. */
export class PyFloat {
  constructor(readonly value: number) {}
}

/** `json.dumps(value, sort_keys=True)`: sorted keys, ", " and ": " separators, non-ASCII escaped. */
export function pythonJson(value: unknown): string {
  if (value instanceof PyFloat) return Number.isInteger(value.value) ? `${value.value}.0` : String(value.value);
  if (Array.isArray(value)) return `[${value.map(pythonJson).join(', ')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, item]) => `${pythonJson(key)}: ${pythonJson(item)}`).join(', ')}}`;
  }
  if (typeof value === 'string') return JSON.stringify(value).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  return JSON.stringify(value);
}

/** The agents' input hash of a proposed action. */
export const inputHash = (proposedAction: unknown) => createHash('sha256').update(pythonJson(proposedAction)).digest('hex');

/** Great-circle distance in km, to one place, as match-v1 words it. */
export function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(h)) * 10) / 10;
}
