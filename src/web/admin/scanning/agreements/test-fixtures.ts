import type { Agreement, AgreementVersion } from '@/shared/contracts/scan-agreements.ts';
import { json, membershipFixture, problem } from '@/web/lib/test-utils.tsx';

export const northwind = membershipFixture('o1', { orgName: 'Northwind', orgSlug: 'northwind' });

export const version = (n: number, over: Partial<AgreementVersion> = {}): AgreementVersion => ({
  id: `v${n}`,
  version: n,
  title: 'Guest waiver',
  body: `Terms ${n}`,
  publishedAt: Date.UTC(2026, 10, 12, 20),
  requiresReaccept: false,
  ...over,
});

export const waiver = (over: Partial<Agreement> = {}): Agreement => ({
  id: 'a1',
  mode: 'live',
  kind: 'waiver',
  title: 'Guest waiver',
  minors: 'none',
  archivedAt: null,
  current: version(3),
  ...over,
});

const empty = () => json({ items: [], nextCursor: null });
export const emptyList = { '/api/v1/scanning-sessions': empty, '/api/v1/scan-setups': empty };

export interface Call {
  path: string;
  method: string;
  body?: unknown;
}

/** An in-memory agreements API: one agreement, its versions, and a log of the writes. */
export function agreementsApi(
  start: { agreements?: Agreement[]; versions?: AgreementVersion[] } = {},
) {
  const calls: Call[] = [];
  const state = {
    agreements: start.agreements ?? [waiver()],
    versions: start.versions ?? [version(3), version(2), version(1)],
  };
  const body = (init?: RequestInit) => JSON.parse(String(init?.body ?? '{}'));
  const log = (url: URL, init?: RequestInit) => {
    const call: Call = { path: url.pathname, method: String(init?.method ?? 'GET') };
    if (init?.body) call.body = body(init);
    if (call.method !== 'GET') calls.push(call);
  };
  const handlers: Record<string, (url: URL, init?: RequestInit) => Response> = {
    ...emptyList,
    '/api/v1/scan-agreements': (url, init) => {
      log(url, init);
      if (init?.method === 'POST') {
        const made = waiver({ id: 'a-new', ...body(init), current: null });
        state.agreements = [...state.agreements, made];
        return json(made, 201);
      }
      return json({ items: state.agreements, nextCursor: null });
    },
    '/api/v1/scan-agreements/a1': (url, init) => {
      log(url, init);
      if (init?.method === 'PATCH') {
        const patch = body(init);
        const { archived, ...rest } = patch;
        const next = { ...waiver(), ...state.agreements[0], ...rest };
        if (archived !== undefined) next.archivedAt = archived ? 1 : null;
        state.agreements = [next as Agreement];
        return json(next);
      }
      return json(state.agreements[0]);
    },
    '/api/v1/scan-agreements/a1/versions': (url, init) => {
      log(url, init);
      if (init?.method === 'POST') {
        const made = version((state.versions[0]?.version ?? 0) + 1, {
          ...body(init),
          publishedAt: null,
        });
        state.versions = [made, ...state.versions];
        return json(made, 201);
      }
      return json({ items: state.versions, nextCursor: null });
    },
  };
  handlers['/api/v1/scan-agreements/a-new/versions'] = (url, init) => {
    log(url, init);
    return json(version(1, { ...body(init), publishedAt: null }), 201);
  };
  for (const n of [1, 2, 3, 4, 5]) {
    handlers[`/api/v1/scan-agreements/a1/versions/${n}`] = (url, init) => {
      log(url, init);
      const at = state.versions.findIndex((v) => v.version === n);
      const found = state.versions[at];
      if (!found || found.publishedAt) {
        return problem(409, 'AGREEMENT_VERSION_PUBLISHED', 'That version is published.');
      }
      const next = { ...found, ...body(init) };
      state.versions = state.versions.map((v, i) => (i === at ? next : v));
      return json(next);
    };
    handlers[`/api/v1/scan-agreements/a1/versions/${n}/publish`] = (url, init) => {
      log(url, init);
      const at = state.versions.findIndex((v) => v.version === n);
      const found = state.versions[at];
      if (!found) return problem(404, 'NOT_FOUND', 'No such version.');
      const published = { ...found, publishedAt: Date.UTC(2026, 11, 1, 20) };
      state.versions = state.versions.map((v, i) => (i === at ? published : v));
      state.agreements = [{ ...(state.agreements[0] as Agreement), current: published }];
      return json(state.agreements[0]);
    };
  }
  return { calls, handlers, state };
}
