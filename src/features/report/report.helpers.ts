import { Prisma } from '../../generated/prisma/client.js';

export const ZERO = new Prisma.Decimal(0);
const HOUR_MS = 60 * 60_000;

// Stored decimals carry trailing zeros ("150.000000000000000000"); reports don't.
export function amount(value: Prisma.Decimal): string {
  const fixed = value.toFixed();
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}

type Category = { code: string; name: string };

/**
 * Totals per category and unit. Quantities are only ever added within one category and unit (data-model rule),
 * so a report never adds packs to kilograms.
 */
export class Tally<K extends string> {
  private readonly rows = new Map<
    string,
    { category: Category; unit: string; values: Record<K, Prisma.Decimal> }
  >();

  constructor(private readonly keys: readonly K[]) {}

  add(
    category: Category,
    unit: string,
    key: K,
    value: Prisma.Decimal | string | number,
  ): this {
    const id = `${category.code}|${unit}`;
    let row = this.rows.get(id);
    if (!row) {
      row = {
        category,
        unit,
        values: Object.fromEntries(this.keys.map((k) => [k, ZERO])) as Record<
          K,
          Prisma.Decimal
        >,
      };
      this.rows.set(id, row);
    }
    row.values[key] = row.values[key].plus(value);
    return this;
  }

  list(): ({ category: Category; unit: string } & Record<K, string>)[] {
    return [...this.rows.values()]
      .sort(
        (a, b) =>
          a.category.name.localeCompare(b.category.name) ||
          a.unit.localeCompare(b.unit),
      )
      .map((row) => ({
        category: { code: row.category.code, name: row.category.name },
        unit: row.unit,
        ...(Object.fromEntries(
          this.keys.map((k) => [k, amount(row.values[k])]),
        ) as Record<K, string>),
      }));
  }
}

/** Counts per status, every status present (zero when none). */
export function countBy<S extends string>(
  statuses: readonly S[],
  values: Iterable<S>,
): Record<S, number> {
  const counts = Object.fromEntries(statuses.map((s) => [s, 0])) as Record<
    S,
    number
  >;
  for (const value of values) counts[value] += 1;
  return counts;
}

export function hoursBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / HOUR_MS;
}

/** The median, to one decimal place; null when there is nothing to measure. */
export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const value =
    sorted.length % 2
      ? sorted[middle]
      : (sorted[middle - 1] + sorted[middle]) / 2;
  return Math.round(value * 10) / 10;
}

/** part / whole to four decimal places; null when the whole is zero. */
export function share(
  part: Prisma.Decimal,
  whole: Prisma.Decimal,
): number | null {
  return whole.isZero() ? null : Number(part.div(whole).toDecimalPlaces(4));
}

/**
 * Small-number suppression on public reports: a count of individual members from 1 to 2 shows as "fewer than 3",
 * so one person's activity can't be picked out. Zero is shown, since it says nothing about anyone.
 */
export function publicCount(count: number): number | 'FEWER_THAN_3' {
  return count > 0 && count < 3 ? 'FEWER_THAN_3' : count;
}

/** Remembers a public report for a minute, so a busy page doesn't recalculate it on every load. */
export class MinuteCache<T> {
  private readonly entries = new Map<
    string,
    { at: number; value: Promise<T> }
  >();

  get(key: string, build: () => Promise<T>, now = Date.now()): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && now - hit.at < 60_000) return hit.value;
    const value = build();
    this.entries.set(key, { at: now, value });
    // A failed build isn't remembered.
    value.catch(() => this.entries.delete(key));
    return value;
  }

  clear(): void {
    this.entries.clear();
  }
}
