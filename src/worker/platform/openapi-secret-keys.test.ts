import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { buildOpenApiDocument } from './openapi-document.ts';
import { KNOWN_LEAKS } from './openapi-secret-allowlist.ts';
import { ISSUED } from './openapi-secret-allowlist-issued.ts';
import { PUBLIC } from './openapi-secret-allowlist-public.ts';

type Json = Record<string, unknown>;
type Hit = { key: string; sig: string; at: string; op: string };

const ALLOWED = [...ISSUED, ...PUBLIC];
const WORDS = new Set(
  'pin pins code codes secret secrets hash hashes mac token tokens key keys setup password passcode'.split(
    ' ',
  ),
);
const SUBSCHEMAS = ['allOf', 'anyOf', 'oneOf', 'prefixItems'] as const;
const MAX_DEPTH = 40;

const doc = buildOpenApiDocument(createApp({ stores: fakeAuth().stores })) as unknown as Json;
const schemas = ((doc.components as Json)?.schemas ?? {}) as Record<string, Json>;

/** camelCase words, so `mapping`, `keyboard`, `pinned` and `barcode` do not match. */
const words = (k: string): string[] =>
  (k.match(/[A-Z]?[a-z0-9]+|[A-Z]+(?![a-z])/g) ?? []).map((w) => w.toLowerCase());

const resolve = (s: unknown): Json => {
  let cur = (s ?? {}) as Json;
  for (let i = 0; i < MAX_DEPTH && typeof cur.$ref === 'string'; i++)
    cur = schemas[cur.$ref.split('/').pop() as string] ?? {};
  return cur;
};

/** Type of a property schema with null dropped; an enum counts as `enum`. */
function sig(s: unknown, depth = 0): string {
  const r = resolve(s);
  if (r.enum || r.const !== undefined) return 'enum';
  const parts = new Set<string>();
  for (const k of SUBSCHEMAS)
    if (Array.isArray(r[k]) && depth < 8)
      for (const m of r[k] as unknown[]) parts.add(sig(m, depth + 1));
  for (const t of ([] as unknown[]).concat(r.type ?? [])) parts.add(String(t));
  parts.delete('null');
  return [...parts].sort().join('|') || '?';
}

/**
 * Schema keywords the walk understands. Any other keyword fails the test, so a
 * new one cannot hide properties from it.
 */
const KEYWORDS = new Set(
  (
    '$ref type format enum const description title default example examples deprecated nullable ' +
    'readOnly writeOnly properties required items additionalProperties allOf anyOf oneOf prefixItems ' +
    'minimum maximum exclusiveMinimum exclusiveMaximum multipleOf minLength maxLength pattern ' +
    'minItems maxItems uniqueItems minProperties maxProperties propertyNames discriminator'
  ).split(' '),
);
const unknownKeywords = new Set<string>();

const reached = new Map<string, Set<string>>();
const hits: Hit[] = [];
let responses = 0;

function walk(node: unknown, op: string, at: string, via: string[]): void {
  if (!node || typeof node !== 'object' || via.length > MAX_DEPTH) return;
  const n = node as Json;
  if (typeof n.$ref === 'string') {
    if (via.includes(n.$ref)) return;
    walk(schemas[n.$ref.split('/').pop() as string], op, at, [...via, n.$ref]);
    return;
  }
  for (const k of Object.keys(n)) if (!KEYWORDS.has(k)) unknownKeywords.add(`${k} in ${op}`);
  for (const [p, v] of Object.entries((n.properties ?? {}) as Json)) {
    reached.get(op)?.add(p);
    if (words(p).some((w) => WORDS.has(w))) hits.push({ key: p, sig: sig(v), at, op });
    walk(v, op, p, via);
  }
  walk(n.items, op, at, via);
  if (n.additionalProperties && typeof n.additionalProperties === 'object')
    walk(n.additionalProperties, op, at, via);
  for (const k of SUBSCHEMAS)
    if (Array.isArray(n[k])) for (const m of n[k] as unknown[]) walk(m, op, at, via);
}

for (const item of Object.values((doc.paths ?? {}) as Record<string, Json>))
  for (const m of ['get', 'post', 'put', 'patch', 'delete']) {
    const o = item[m] as Json | undefined;
    if (!o) continue;
    const op = String(o.operationId);
    reached.set(op, new Set());
    for (const [status, r] of Object.entries((o.responses ?? {}) as Json)) {
      if (!status.startsWith('2')) continue;
      responses++;
      for (const media of Object.values(((r as Json).content ?? {}) as Json))
        walk((media as Json).schema, op, '', []);
    }
  }

const allowed = (h: Hit): boolean =>
  ALLOWED.some(
    (a) =>
      a.key === h.key &&
      a.types.includes(h.sig) &&
      (a.operationIds === 'any' || a.operationIds.includes(h.op)) &&
      (!a.at || a.at.includes(h.at)),
  );
const leaks = (h: Hit): boolean =>
  KNOWN_LEAKS.some((l) => l.key === h.key && l.operationId === h.op);

// Capability links on GET /passes/{id} and GET /bundles are by design and are not
// credential-named keys, so a key-name walk cannot see them.
describe('credential-looking keys in 2xx responses', () => {
  it('walks every operation, following $ref', () => {
    expect(responses).toBeGreaterThan(800);
  });

  it('knows every schema keyword it meets', () => {
    expect([...unknownKeywords].sort()).toEqual([]);
  });

  it('reaches keys behind $ref (canaries)', () => {
    const all = (op: string) => reached.get(op) ?? new Set<string>();
    expect(all('scan-staff.getScanStaffByIdBadgesPreview')).toContain('holderEmailMasked');
    for (const k of ['badgeState', 'pinLockedToday'])
      expect(all('scan-staff.getScanStaff')).toContain(k);
    expect(all('scan-staff.getScanStaffByIdBadges')).toContain('onboarding');
    expect(all('me.getMeBadges')).toContain('setupCodeExpiresAt');
  });

  it('every hit is allowed for its operation, type and place', () => {
    const bad = hits
      .filter((h) => !allowed(h) && !leaks(h))
      .map((h) => `${h.key} (${h.sig}) at "${h.at}" in ${h.op}`);
    expect([...new Set(bad)].sort()).toEqual([]);
  });

  it('keeps no stale entry', () => {
    const stale = ALLOWED.filter(
      (a) =>
        !hits.some(
          (h) =>
            a.key === h.key &&
            a.types.includes(h.sig) &&
            (a.operationIds === 'any' || a.operationIds.includes(h.op)) &&
            (!a.at || a.at.includes(h.at)),
        ),
    ).map((a) => `${a.key}: ${a.reason}`);
    expect(stale).toEqual([]);
  });

  it('names an operation for every entry that carries a one-time secret', () => {
    const anyString = ALLOWED.filter(
      (a) => a.operationIds === 'any' && a.types.some((t) => /string|object|array|\?/.test(t)),
    ).filter((a) => !a.metadata);
    expect(anyString.map((a) => a.key)).toEqual([]);
  });

  it('lists every known leak that still shows in the document', () => {
    for (const l of KNOWN_LEAKS)
      expect(
        hits.some((h) => h.key === l.key && h.op === l.operationId),
        `${l.operationId} ${l.key} is gone: remove it from KNOWN_LEAKS`,
      ).toBe(true);
  });
});
