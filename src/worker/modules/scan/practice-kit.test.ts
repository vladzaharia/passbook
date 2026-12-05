import { expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import {
  kit,
  member,
  request,
  setupPairingAuthorityFixture,
  templateId,
} from './repo-pairing-authority-split-test-fixtures.ts';

setupPairingAuthorityFixture();

const NOW = 1_700_000_000_000;

async function liveSession(accepts: unknown = { templateIds: [templateId] }) {
  const id = `live-${kit.fx.ids.token(8)}`;
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
     VALUES (?,?,'live','Front door','active',?,?,'UTC',?,?)`,
    [id, kit.org.id, JSON.stringify(accepts), JSON.stringify({ direction: 'both' }), NOW, NOW],
  );
  return id;
}

async function staffMember(name: string) {
  const id = `staff-${kit.fx.ids.token(8)}`;
  await run(
    kit.env.DB,
    `INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,created_at,updated_at) VALUES (?,?,?,'door','x',?,?,?)`,
    [id, kit.org.id, `${name} ${id}`, NOW, NOW, NOW],
  );
  return id;
}

async function headers() {
  const actor = await member();
  return { ...actor.session.headers, 'x-passbook-mode': 'test' };
}

it('creates a labelled Test mirror and leaves Live untouched', async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const staffId = await staffMember('Sam');
  const res = await request('POST', '/scan-practice/kits', h, { sessionId, staffId });
  expect(res.status).toBe(200);
  const body = (await res.json()) as {
    testSessionId: string;
    edition: string;
    passes: { personaId: string; staffId: string | null; label: string; passId: string }[];
  };
  expect(body.edition).toMatch(/^[0-9A-F]{4}$/);
  expect(body.passes.map((p) => p.personaId).sort()).toEqual(['p1', 'p2']);
  expect(body.passes.every((p) => p.label === 'Practice')).toBe(true);
  const mirror = await first<{ mode: string; accepts: string }>(
    kit.env.DB,
    'SELECT mode,accepts FROM scanning_sessions WHERE id=?',
    [body.testSessionId],
  );
  expect(mirror?.mode).toBe('test');
  expect(JSON.parse(mirror?.accepts ?? '{}').templateIds).toEqual([templateId]);
  const rows = await all<{ mode: string; display_subtitle: string }>(
    kit.env.DB,
    'SELECT mode,display_subtitle FROM passes WHERE id IN (SELECT pass_id FROM scan_practice_passes WHERE live_session_id=?)',
    [sessionId],
  );
  expect(rows).toHaveLength(2);
  expect(rows.every((r) => r.mode === 'test' && r.display_subtitle === 'Practice')).toBe(true);
  expect(
    await first(kit.env.DB, 'SELECT COUNT(*) AS n FROM scanning_sessions WHERE id=? AND mode=?', [
      sessionId,
      'live',
    ]),
  ).toEqual({ n: 1 });
});

it('re-syncs the same mirror and lists unreleased templates', async () => {
  const h = await headers();
  const sessionId = await liveSession({ templateIds: [templateId, 'tpl-unreleased'] });
  const first1 = await (await request('POST', '/scan-practice/kits', h, { sessionId })).json();
  await run(
    kit.env.DB,
    `UPDATE scanning_sessions SET hours=NULL,time_zone='America/Chicago' WHERE id=?`,
    [sessionId],
  );
  const second = (await (
    await request('POST', '/scan-practice/kits', h, { sessionId })
  ).json()) as {
    testSessionId: string;
    edition: string;
    unmirroredTemplateIds: string[];
  };
  expect(second.testSessionId).toBe((first1 as { testSessionId: string }).testSessionId);
  expect(second.edition).not.toBe((first1 as { edition: string }).edition);
  expect(second.unmirroredTemplateIds).toEqual(['tpl-unreleased']);
  expect(
    await first(kit.env.DB, 'SELECT time_zone FROM scanning_sessions WHERE id=?', [
      second.testSessionId,
    ]),
  ).toEqual({ time_zone: 'America/Chicago' });
});

it('refuses Live mode and rotates a staff member generation on reset', async () => {
  const h = await headers();
  const sessionId = await liveSession();
  const staffId = await staffMember('Alex');
  const live = await request(
    'POST',
    '/scan-practice/kits',
    { ...h, 'x-passbook-mode': 'live' },
    { sessionId },
  );
  expect(live.status).toBe(422);
  await request('POST', '/scan-practice/kits', h, { sessionId, staffId });
  const reset = await request(
    'POST',
    `/scan-practice/kits/${sessionId}/staff/${staffId}/reset`,
    h,
    {
      chapter: 'door',
    },
  );
  expect(reset.status).toBe(200);
  const body = (await reset.json()) as { passes: { personaId: string; generation: number }[] };
  expect(body.passes.find((p) => p.personaId === 'p1')?.generation).toBe(2);
  const history = await request(
    'GET',
    `/scan-practice/kits/${sessionId}/staff/${staffId}/history`,
    h,
  );
  expect(history.status).toBe(200);
  expect(await history.json()).toEqual({ items: [], resets: 1 });
});
