import { expect } from 'vitest';
import type { AppEnv } from './env.ts';
import { type AuditCase, type AuditWorld, asSso } from './org-b-audit-test-fixtures.ts';

/**
 * The org A twin of a refused row: the same request for org A's own rows must not be a 404, so a row that
 * 404s only because its URL names no route cannot pass as a refusal. A scope-refused row is 403 for org A too.
 * `ownRowMissing` names the code of the 404 a handler gives when org A has no such row; the route coverage test
 * proves the URL matches a registered route.
 */
export async function expectTwin(w: AuditWorld, c: AuditCase): Promise<void> {
  const res = await asSso(w, c);
  const text = await res.clone().text();
  const code = /"code":"([A-Z_]+)"/.exec(text)?.[1] ?? '';
  const label = `${c.method} ${c.path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, 'ID')} ${res.status} ${code}`;
  if (c.scopeRefused) {
    expect({ s: res.status, t: text.includes('ORG_SSO_SCOPE') }, label).toEqual({
      s: 403,
      t: true,
    });
    return;
  }
  // The router's own 404 is the generic NOT_FOUND, so only a handler-specific code proves the handler ran.
  if (c.ownRowMissing) {
    expect(c.ownRowMissing, `${label}: name a handler-specific code`).not.toBe('NOT_FOUND');
    expect({ s: res.status, code }, label).toEqual({ s: 404, code: c.ownRowMissing });
    return;
  }
  // A 401 or 403 means org A never reached the handler, so org B's 404 would prove nothing. The one
  // exception is a 403 the handler raises after the org check (the Google provider is off in tests).
  if (res.status === 403 && HANDLER_403.has(code)) return;
  expect([401, 403, 404], label).not.toContain(res.status);
}

const HANDLER_403 = new Set(['WALLET_PROVIDER_DISABLED']);

/** Workflow bindings that record a start and run nothing, so an org A twin leaves no instance running. */
export function fakeWorkflows(): Partial<AppEnv> {
  const fake = () => ({
    async create(options: { id: string }) {
      return { id: options.id };
    },
  });
  return {
    IDENTITY_PROVISION: fake(),
    CHANNEL_APPLY: fake(),
    ORG_EXPORT: fake(),
    ORG_PURGE: fake(),
  } as unknown as Partial<AppEnv>;
}

/** Every twin in order, reporting all mismatches together. */
export async function expectTwins(w: AuditWorld, rows: AuditCase[]): Promise<void> {
  const bad: string[] = [];
  for (const c of rows) {
    try {
      await expectTwin(w, c);
    } catch (e) {
      bad.push(String((e as Error).message).split('\n')[0] ?? '');
    }
  }
  expect(bad).toEqual([]);
}
