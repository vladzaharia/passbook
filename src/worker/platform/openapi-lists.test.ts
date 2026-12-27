import { describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../test/helpers/index.ts';
import { createApp } from '../app.ts';
import { buildOpenApiDocument } from './openapi-document.ts';

type Param = { name: string; in: string; deprecated?: boolean; 'x-platform-only'?: boolean };
type Op = {
  operationId: string;
  parameters?: Param[];
  responses?: Record<string, { content?: Record<string, { schema?: Schema }> }>;
};
type Schema = { $ref?: string; properties?: Record<string, unknown> };
type Doc = {
  paths: Record<string, Record<string, Op>>;
  components: { schemas: Record<string, Schema> };
};

const doc = buildOpenApiDocument(createApp({ stores: fakeAuth().stores })) as unknown as Doc;
const ops = Object.entries(doc.paths).flatMap(([path, item]) =>
  Object.entries(item).map(([method, op]) => ({ path, method, op })),
);
/** A 200 body's schema, with a named one (`$ref`) read through the components. */
const bodyOf = (op: Op): Schema | undefined => {
  const schema = op.responses?.['200']?.content?.['application/json']?.schema;
  return schema?.$ref ? doc.components.schemas[schema.$ref.split('/').pop() ?? ''] : schema;
};
const queryNames = (op: Op) => (op.parameters ?? []).filter((p) => p.in === 'query');

/** Reads one object, one map or one result, or a set with a hard cap (a pass's notes, a session's scanners): no collection to page. */
const NOT_COLLECTIONS = new Set([
  '/api/v1/orgs/{id}/entitlements',
  '/api/v1/platform/orgs/{id}/entitlements',
  '/api/v1/templates/previews',
  '/api/v1/delivery',
  '/api/v1/settings',
  '/api/v1/platform/settings',
  '/api/v1/scan/passes/{passId}/notes',
  '/api/v1/scans/passes/{passId}/notes',
  '/api/v1/scan/devices',
  '/api/v1/identities/{id}/certificates',
  '/api/v1/platform/apple-calls',
  '/api/v1/platform/apple/identities',
  // Found once the filter read named schemas: each is a capped list, not a collection to page.
  '/api/v1/passes/views',
  '/api/v1/me/tours',
  // The current version plus up to five retained versions. No older values are available.
  '/api/v1/me/profile/photos',
  '/api/v1/me/profile/history',
  '/api/v1/practice',
  '/api/v1/webhook-endpoints/{id}/tests',
  // One row per endpoint of an event: capped by the endpoint limit.
  '/api/v1/events/{id}/deliveries',
  '/api/v1/scan/activity',
  '/api/v1/scan/scans',
  '/api/v1/platform/idp/drift',
  // The setup checklist: a fixed list of items, not rows to page.
  '/api/v1/platform/idp/setup',
  // One row per wallet open to the org (at most one per provider and mode): fixed, not a page.
  '/api/v1/orgs/{orgId}/wallet-health',
  // A sandbox's recent device passes: the newest 50, capped by the open-pass limit.
  '/api/v1/developer/device-passes',
  // A session's open help requests: capped by its device count, not a page.
  '/api/v1/scan/help',
  // People on shift in the requester's session: capped at 100 and deduped live, not a page.
  '/api/v1/scan/approvers',
  // One entry per round of the practice kit: capped by the round list, not a page.
  '/api/v1/scan/practice/progress',
  // The kiosk's host picker: a name search capped to a few matches, not a page.
  '/api/v1/scan/kiosk/hosts',
  // The kiosk wizard's nine fixed starting points.
  '/api/v1/kiosk-presets',
  // One gallery of a screen kind: its fixed preset ids, at most twelve.
  '/api/v1/screen-presets',
  // The objects one connector type can sync: a fixed catalog of the type, not a page.
  '/api/v1/connectors/{type}/objects',
  // A pass's agreement acceptances: the newest 100, bounded by the frozen contract.
  '/api/v1/passes/{id}/agreements',
  // A staff member's badges: at most 3 active plus a history capped at 50, not a page.
  '/api/v1/scan-staff/{id}/badges',
  // A holder's own data requests (one open per kind and org) and the orgs where they hold a pass: bounded by the person, not a page.
  '/api/v1/me/data-requests',
  // An org's data requests: the newest page of a bounded queue, no cursor.
  '/api/v1/data-requests',
  '/api/v1/me/data-requests/orgs',
  // The holder's own approvals: the newest 100, not a page.
  '/api/v1/me/approvals',
  // The approver's own receipts: the newest 100 of the last 24 hours, not a page.
  '/api/v1/scan/approvals/receipts',
  // The devices a tag job can target: one org's scanners and tablets, bounded by the device cap, not a page.
  '/api/v1/nfc/tag-devices',
  // The holder's own badges: one per staff link, a handful at most, not a page.
  '/api/v1/me/badges',
  // The platform notices an org sees: open and recent incidents aimed at it, the newest 20, not a page.
  '/api/v1/orgs/{id}/notices',
]);
/** Streams keep `after`: a position in an ordered log, not a page. */
const STREAMS = new Set(['/api/v1/events', '/api/v1/scan/live']);

const collections = ops.filter(({ path, method, op }) => {
  const schema = bodyOf(op);
  return (
    method === 'get' &&
    path.startsWith('/api/v1/') &&
    !NOT_COLLECTIONS.has(path) &&
    schema?.properties &&
    'items' in schema.properties
  );
});

describe('collection GETs', () => {
  it('finds the collections', () => {
    expect(collections.length).toBeGreaterThan(60);
  });

  it('return nextCursor in the page', () => {
    const missing = collections.filter(({ op }) => {
      const props = bodyOf(op)?.properties;
      return !props || !('nextCursor' in props);
    });
    expect(missing.map((m) => m.path)).toEqual([]);
  });

  it('take cursor, and only the two streams take after', () => {
    const noCursor = collections.filter(
      ({ path, op }) => !STREAMS.has(path) && !queryNames(op).some((p) => p.name === 'cursor'),
    );
    expect(noCursor.map((m) => m.path)).toEqual([]);
    const afters = collections.filter(({ path, op }) =>
      queryNames(op).some((p) => p.name === 'after' && !p.deprecated && !STREAMS.has(path)),
    );
    expect(afters.map((m) => m.path)).toEqual([]);
  });
});

describe('parameter marks', () => {
  const pairs = { from: 'createdAfter', to: 'createdBefore', since: 'updatedSince' };

  it('mark an old time name deprecated wherever its alias exists', () => {
    let seen = 0;
    for (const { op } of ops) {
      const names = queryNames(op);
      for (const [old, alias] of Object.entries(pairs)) {
        const p = names.find((q) => q.name === old);
        if (!p || !names.some((q) => q.name === alias)) continue;
        seen++;
        expect(p.deprecated).toBe(true);
      }
    }
    expect(seen).toBeGreaterThanOrEqual(6);
  });

  it('offer the aliases on audit, scans, roster and summary', () => {
    const has = (path: string, name: string) =>
      queryNames(doc.paths[path]?.get as Op).some((p) => p.name === name);
    expect(has('/api/v1/audit', 'createdAfter')).toBe(true);
    expect(has('/api/v1/audit/platform', 'createdBefore')).toBe(true);
    expect(has('/api/v1/scans', 'createdAfter')).toBe(true);
    expect(has('/api/v1/scan/roster', 'updatedSince')).toBe(true);
    expect(has('/api/v1/scan/summary', 'updatedSince')).toBe(true);
  });

  it('tag every orgId query parameter x-platform-only', () => {
    const orgIds = ops.flatMap(({ op }) => queryNames(op).filter((p) => p.name === 'orgId'));
    expect(orgIds.length).toBeGreaterThan(50);
    expect(orgIds.filter((p) => !p['x-platform-only'])).toEqual([]);
  });
});
