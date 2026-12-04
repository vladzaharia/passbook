import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { all, run } from '../../platform/db.ts';
import { EXPORT_ENTITIES, exportPage } from '../org-lifecycle/repo-export.ts';
import { type Api, BASE, setupApi } from '../webhooks/api-test-fixtures.ts';
import { type Net, stubNet } from '../webhooks/deliver-test-fixtures.ts';
import { recordPassEvent } from './record.ts';
import { badgeSignInEventStmt } from './repo-badge-sign-in.ts';

let api: Api;
let net: Net;
beforeAll(async () => {
  api = await setupApi();
  net = stubNet();
});
afterAll(() => net.restore());

/**
 * An org with a pass that has one ordinary event (`pass.voided`) and one `badge_sign_in`, and an endpoint
 * subscribed to BOTH kinds in storage, so a delivery of the internal one would be the endpoint's own doing.
 */
async function scene() {
  const orgId = await api.otherOrg();
  const admin = await api.member(['org_admin'], { orgId });
  const key = await api.key({ scopes: ['passes:read'], orgId });
  const pass = await api.rig.kit.pass({ orgId });
  const created = await api.call(
    'POST',
    BASE,
    { orgId, url: 'https://hooks.example.com/r/s3cr3t-zz', eventTypes: ['pass.issued'] },
    admin,
  );
  const endpointId = (created.json as { endpoint: { id: string } }).endpoint.id;
  await run(api.rig.db, 'UPDATE webhook_endpoints SET event_types = ? WHERE id = ?', [
    '["pass.issued","pass.voided","badge_sign_in"]',
    endpointId,
  ]);
  const { clock } = api.rig.kit;
  clock.advance(1000);
  await api.rig.db.batch([
    badgeSignInEventStmt(api.rig.db, {
      id: `${pass.id}-si`,
      orgId,
      passId: pass.id,
      mode: 'live',
      badgeId: 'b1',
      at: clock.now(),
    }),
  ]);
  clock.advance(1000);
  await recordPassEvent(api.rig.kit.ctx, {
    orgId,
    passId: pass.id,
    mode: 'live',
    kind: 'pass.voided',
    data: {},
    at: clock.now(),
  });
  // The thing the other tests search for does exist in storage.
  const stored = await all<{ kind: string }>(
    api.rig.db,
    'SELECT kind FROM pass_events WHERE pass_id = ?',
    [pass.id],
  );
  expect(stored.map((s) => s.kind)).toContain('badge_sign_in');
  return { orgId, admin, key, pass, endpointId };
}

describe('badge_sign_in is internal', () => {
  it('is absent from the passes events API while an ordinary event is listed', async () => {
    const s = await scene();
    const res = await api.call('GET', `/api/v1/passes/${s.pass.id}/events`, undefined, s.key);
    expect(res.status).toBe(200);
    const kinds = (res.json.items as { kind: string }[]).map((e) => e.kind);
    expect(kinds).toContain('pass.voided');
    expect(kinds).not.toContain('badge_sign_in');
  });

  it('is absent from the event feed while an ordinary event is on it', async () => {
    const s = await scene();
    const res = await api.call(
      'GET',
      `/api/v1/events?orgId=${s.orgId}&limit=100`,
      undefined,
      s.key,
    );
    expect(res.status).toBe(200);
    const types = (res.json.items as { type: string }[]).map((e) => e.type);
    expect(types).toContain('pass.voided');
    expect(types).not.toContain('badge_sign_in');
    const fed = await all<{ kind: string }>(
      api.rig.db,
      'SELECT kind FROM event_feed WHERE pass_id = ?',
      [s.pass.id],
    );
    expect(fed.map((f) => f.kind)).not.toContain('badge_sign_in');
  });

  it('is never delivered to a subscribed endpoint that does receive an ordinary event', async () => {
    const s = await scene();
    const rows = await all<{ kind: string }>(
      api.rig.db,
      `SELECT f.kind FROM webhook_deliveries d JOIN event_feed f ON f.seq = d.event_seq
       WHERE d.endpoint_id = ?`,
      [s.endpointId],
    );
    expect(rows.map((r) => r.kind)).toContain('pass.voided');
    expect(rows.map((r) => r.kind)).not.toContain('badge_sign_in');
    const listed = await api.call('GET', `${BASE}/${s.endpointId}/deliveries`, undefined, s.admin);
    expect(listed.status).toBe(200);
    expect(listed.text).toContain('pass.voided');
    expect(listed.text).not.toContain('badge_sign_in');
  });

  it('is not created by a replay of everything, missing events included', async () => {
    const s = await scene();
    const before = await all(api.rig.db, 'SELECT 1 FROM webhook_deliveries WHERE endpoint_id = ?', [
      s.endpointId,
    ]);
    expect(before.length).toBeGreaterThan(0);
    const res = await api.call(
      'POST',
      `${BASE}/${s.endpointId}/replay`,
      { from: 0, to: 4e12, include: 'all', missing: true },
      s.admin,
    );
    expect(res.status).toBe(200);
    const rows = await all<{ kind: string }>(
      api.rig.db,
      `SELECT f.kind FROM webhook_deliveries d JOIN event_feed f ON f.seq = d.event_seq
       WHERE d.endpoint_id = ?`,
      [s.endpointId],
    );
    expect(rows.map((r) => r.kind)).toContain('pass.voided');
    expect(rows.map((r) => r.kind)).not.toContain('badge_sign_in');
  });

  it('is left out of every organization export entity', async () => {
    const s = await scene();
    const pages: Record<string, string> = {};
    for (const entity of EXPORT_ENTITIES)
      pages[entity.name] = JSON.stringify(
        (await exportPage(api.rig.db, entity, s.orgId, 0, 500)).rows,
      );
    expect(pages.pass_events).toContain('pass.voided');
    // An endpoint's own subscription list is its configuration, not an event.
    expect(pages.webhook_endpoints).toContain('pass.voided');
    for (const [name, body] of Object.entries(pages))
      if (name !== 'webhook_endpoints')
        expect(body, `export entity ${name}`).not.toContain('badge_sign_in');
  });
});
