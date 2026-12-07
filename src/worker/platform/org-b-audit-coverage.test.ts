import { expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/fake-auth.ts';
import { createApp } from '../app.ts';
import { orgSsoStatusOfHandler } from './openapi.ts';
import { dataRequestRows } from './org-b-audit-rows-data-requests-test-fixtures.ts';
import { orgsRows } from './org-b-audit-rows-orgs-test-fixtures.ts';
import { type RestIds, restRows } from './org-b-audit-rows-rest-test-fixtures.ts';
import { templateRows } from './org-b-audit-rows-templates-test-fixtures.ts';
import type { AuditWorld, OrgRows } from './org-b-audit-test-fixtures.ts';

// Every scoped route in the audited groups has a row in the org B tables, or is named below with a reason.
// A new scoped route in these groups fails here until it gets a row or an entry in EXCLUDED.
const GROUPS = [
  '/api/v1/orgs/',
  '/api/v1/templates/',
  '/api/v1/data-requests',
  '/api/v1/passes',
  '/api/v1/pass-imports',
  '/api/v1/assistant',
  '/api/v1/identities',
  '/api/v1/audit',
  '/api/v1/metrics',
  '/api/v1/request-logs',
];

/** Scoped routes with no row, each with the reason. */
const EXCLUDED: Record<string, string> = {};

const toRegex = (path: string) =>
  new RegExp(
    `^${path
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
      .replace(/\/\*$/, '(?:/.*)?')
      .replace(/\*/g, '.*')
      .replace(/:[A-Za-z0-9_]+/g, '[^/]+')}/?$`,
  );

const routes = createApp({ stores: fakeAuth().stores }).routes.filter((r) => r.method !== 'ALL');
const scoped = routes.filter(
  (r) => orgSsoStatusOfHandler(r.handler) === 'scoped' && GROUPS.some((g) => r.path.startsWith(g)),
);

const ID = '019b76da-0000-7000-8000-000000000001';
const org = 'org-x';
const rowIds: OrgRows = {
  membershipId: ID,
  invitationId: ID,
  brandId: ID,
  devInvitationId: ID,
  credentialId: ID,
};
const rest: RestIds = { pass: ID, import: ID, thread: ID, identity: ID, log: ID, job: 'job-x' };
const rows = [
  ...orgsRows({ userId: ID } as AuditWorld, org, rowIds),
  ...templateRows(org, 'tpl-x', ID),
  ...dataRequestRows(org, ID, true),
  ...restRows(org, rest, true),
];

const keyOf = (r: { method: string; path: string }) => `${r.method} ${r.path}`;

/** The registered route a row exercises: the most specific match, so a literal beats a `:param`. */
function routeOf(row: { method: string; path: string }) {
  const path = row.path.split('?')[0] ?? '';
  const hits = routes.filter((r) => r.method === row.method && toRegex(r.path).test(path));
  return hits.sort(
    (a, b) => (a.path.match(/:/g)?.length ?? 0) - (b.path.match(/:/g)?.length ?? 0),
  )[0];
}

it('finds the audited scoped routes', () => {
  expect(scoped.length).toBeGreaterThan(60);
});

it('every row names a registered route', () => {
  expect(rows.filter((r) => !routeOf(r)).map((r) => `${r.method} ${r.path}`)).toEqual([]);
});

it('every scoped route in the audited groups has a row or a reasoned exclusion', () => {
  const covered = new Set(
    rows
      .map((r) => routeOf(r))
      .filter(Boolean)
      .map((r) => keyOf(r as never)),
  );
  const missing = scoped.map(keyOf).filter((k) => !covered.has(k) && !(k in EXCLUDED));
  expect(missing).toEqual([]);
});

it('lists no exclusion that has a row or is not a scoped route', () => {
  const covered = new Set(
    rows
      .map((r) => routeOf(r))
      .filter(Boolean)
      .map((r) => keyOf(r as never)),
  );
  const known = new Set(scoped.map(keyOf));
  expect(Object.keys(EXCLUDED).filter((k) => covered.has(k) || !known.has(k))).toEqual([]);
});
