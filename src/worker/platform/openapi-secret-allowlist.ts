/**
 * Response keys that look like credentials, and why each is safe, for
 * `openapi-secret-keys.test.ts`. A key that carries a real one-time secret is
 * allowed only on the named operations (`once`); a key that is harmless
 * everywhere is `'any'` and the test also pins its schema type, so a string
 * secret cannot hide under a boolean, count or timestamp name (`typed`).
 * `meta` is a string, object or array that holds an id, prefix, digest, error
 * code or public value; give it an `at` place or operations where the name is
 * broad (`code`, `key`).
 */
export type Allowed = {
  key: string;
  operationIds: readonly string[] | 'any';
  /** Property place (the parent property name) the entry is limited to. */
  at?: readonly string[];
  /** Resolved schema types, null dropped; an enum is `enum`. */
  types: readonly string[];
  metadata?: true;
  reason: string;
};

export type KnownLeak = { key: string; operationId: string; why: string };

/** A stored secret that a read or list operation returns. Reported, not fixed here. */
export const KNOWN_LEAKS: readonly KnownLeak[] = [];

export const once = (
  key: string,
  operationIds: string[],
  reason: string,
  o: { at?: string[]; types?: string[] } = {},
): Allowed => ({
  key,
  operationIds,
  types: o.types ?? ['string'],
  reason,
  ...(o.at ? { at: o.at } : {}),
});
export const typed = (key: string, types: string[], reason: string): Allowed => ({
  key,
  operationIds: 'any',
  types,
  reason,
});
export const meta = (
  key: string,
  reason: string,
  o: { at?: string[]; ops?: string[]; types?: string[] } = {},
): Allowed => ({
  key,
  operationIds: o.ops ?? 'any',
  types: o.types ?? ['string'],
  metadata: true,
  reason,
  ...(o.at ? { at: o.at } : {}),
});
