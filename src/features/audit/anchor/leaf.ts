import { concat, getBytes, hexlify, keccak256, randomBytes, toUtf8Bytes } from 'ethers';

// The leaf format for an anchored activity-log entry, version 1. Anyone verifying a public entry repeats these
// steps with the published fields; nothing here depends on the database.
//
//   publicDigest  = keccak256(utf8(canonicalJson(publicFields)))
//   privateDigest = keccak256(salt ‖ utf8(canonicalJson(privateFields)))
//   leafHash      = keccak256(keccak256(publicDigest ‖ privateDigest))
//
// Public fields are what an entry says happened; private fields (who did it, a free-text reason, a correlation id)
// are committed but only ever published as privateDigest. Hashing twice keeps a leaf from ever equalling an inner
// node of the tree.
export const LEAF_FORMAT_VERSION = 1;

export type ActivityForLeaf = {
  id: string;
  actorId: string | null;
  action: string;
  subjectType: string;
  subjectId: string;
  reason: string | null;
  safeBefore: unknown;
  safeAfter: unknown;
  correlationId: string | null;
  occurredAt: Date;
};

export type PublicLeafFields = {
  v: number;
  id: string;
  action: string;
  subjectType: string;
  subjectId: string;
  occurredAt: string;
  safeBefore: unknown;
  safeAfter: unknown;
};

/** JSON with every object's keys sorted, at every depth, and no whitespace: the same value always gives the same bytes. */
export function canonicalJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function publicFieldsOf(activity: ActivityForLeaf): PublicLeafFields {
  return {
    v: LEAF_FORMAT_VERSION,
    id: activity.id,
    action: activity.action,
    subjectType: activity.subjectType,
    subjectId: activity.subjectId,
    occurredAt: activity.occurredAt.toISOString(),
    safeBefore: activity.safeBefore ?? null,
    safeAfter: activity.safeAfter ?? null,
  };
}

export const newSalt = (): string => hexlify(randomBytes(32));

export const publicDigestOf = (fields: PublicLeafFields): string => keccak256(toUtf8Bytes(canonicalJson(fields)));

export function privateDigestOf(activity: ActivityForLeaf, salt: string): string {
  const fields = { actorId: activity.actorId, reason: activity.reason, correlationId: activity.correlationId };
  return keccak256(concat([getBytes(salt), toUtf8Bytes(canonicalJson(fields))]));
}

export const leafHashOf = (publicDigest: string, privateDigest: string): string =>
  keccak256(keccak256(concat([getBytes(publicDigest), getBytes(privateDigest)])));
