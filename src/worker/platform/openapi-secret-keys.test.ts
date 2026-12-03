import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/index.ts';
import type { Doc } from '../../../tools/lib/openapi-diff.ts';
import { createApp } from '../app.ts';
import { buildOpenApiDocument } from './openapi-document.ts';

const SECRETISH = /pin|code|secret|hash|mac|token|key|setup/i;

/** Response keys that look like credentials and are safe, with the reason. */
const ONCE = 'issued once in the response that creates it; a replay answers null or omits it';
const ALLOWED: Record<string, string> = {
  badgePinSet: 'boolean: whether a personal badge PIN exists',
  code: 'error, status or reason code; one-time codes have their own names (setupCode, deviceCode)',
  csrfToken: 'the caller own session CSRF token, as the session read has always returned it',
  deviceCode: `CLI sign-in poll secret, ${ONCE}`,
  idempotencyKey: 'boolean on developer logs: whether the call sent a header',
  key: 'a config or catalog key, or the API key create response (shown once)',
  keyCallAt: 'timestamp',
  keyId: 'id of a key, not the key',
  keys: 'count or a list of key summaries (id, name, prefix)',
  keysExpiring: 'count of Test keys that expire soon',
  pin: `staff PIN, ${ONCE}`,
  pinSet: 'boolean: whether a personal PIN exists',
  pinSetAt: 'timestamp of the first set',
  previousKey: 'id and name of the replaced key, no secret',
  publicKey: 'a push or signing public key, public by design',
  reasonCode: 'help request reason code',
  requestHash: 'hash of a help request, not of a secret',
  sandboxKey: 'boolean: whether the sandbox made a key',
  secret: `new Test key secret, ${ONCE}`,
  secretPrefix: 'the visible start of a key; the rest is never stored',
  setup: `object holding setupCode and its expiry, ${ONCE}`,
  setupCode: `badge setup code, ${ONCE}`,
  setupCodeExpiresAt: 'timestamp only, never the code',
  setupExpiresAt: 'timestamp only',
  setupId: 'id of a scanner setup',
  setupUrl: `invitation setup link, ${ONCE}`,
  token: `CLI test token (${ONCE}), the bundle snapshot token on /me/passes, or a try-token`,
  tokenId: 'id of a token, not the token',
  turnstileSiteKey: 'public Turnstile site key, public by design',
  userCode: 'CLI sign-in code the person types; short-lived and not a credential alone',
};

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

function responseSchemas(doc: Doc): unknown[] {
  const out: unknown[] = [];
  for (const item of Object.values(doc.paths ?? {}))
    for (const m of METHODS) {
      const op = item[m] as { responses?: Record<string, unknown> } | undefined;
      out.push(...Object.values(op?.responses ?? {}));
    }
  return out;
}

function keys(node: unknown, out: Set<string>): void {
  if (Array.isArray(node)) for (const n of node) keys(n, out);
  else if (node && typeof node === 'object')
    for (const [k, v] of Object.entries(node)) {
      if (k === 'properties' && v && typeof v === 'object')
        for (const p of Object.keys(v)) out.add(p);
      keys(v, out);
    }
}

describe('no credential-looking key in any response schema', () => {
  const doc = buildOpenApiDocument(createApp({ stores: fakeAuth().stores })) as Doc;
  const found = new Set<string>();
  for (const res of responseSchemas(doc)) keys(res, found);

  it('every matching key is allowlisted with a reason', () => {
    const bad = [...found].filter((k) => SECRETISH.test(k) && !(k in ALLOWED)).sort();
    expect(bad).toEqual([]);
  });

  it('keeps no stale allowlist entries', () => {
    expect(Object.keys(ALLOWED).filter((k) => !found.has(k))).toEqual([]);
  });
});
