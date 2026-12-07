import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock, systemClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { seedNote } from './incident-test-fixtures.ts';
import { postUpdate } from './incidents-update.ts';

const fake = fakeAuth();
const app = createApp({ stores: fake.stores });
let base: AppEnv;
let f: ReturnType<typeof fixtures>;
beforeAll(async () => {
  base = await makeEnv();
  fake.bindSessions(env.DB, systemClock);
  f = fixtures(base);
});
beforeEach(async () => {
  await run(env.DB, 'DELETE FROM status_incidents');
});

const send = (path: string, init: { method?: string; body?: unknown } = {}) =>
  app.request(
    `/api/v1/status/incidents${path}`,
    {
      method: init.method ?? 'POST',
      headers: {
        ...fake.admin(),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    },
    base,
  );
const open = async (body: Record<string, unknown> = {}) => {
  const res = await send('', {
    body: { title: 'Push delayed', note: 'Pushes arrive late.', impact: 'degraded', ...body },
  });
  expect(res.status).toBe(201);
  return (await res.json()) as {
    id: string;
    status: string;
    impact: string;
    updatedAt: number;
    updates: { id: string; body: string; status: string; impact: string }[];
  };
};
const audits = async (id: string) =>
  (
    await all<{ action: string }>(
      env.DB,
      'SELECT action FROM audit_log WHERE target_id = ? ORDER BY id',
      [id],
    )
  ).map((r) => r.action);

describe('incident updates', () => {
  it('post an update: the note follows the latest update, one audit row per write', async () => {
    const note = await open();
    const res = await send(`/${note.id}/updates`, {
      body: { status: 'identified', impact: 'outage', body: 'Found the cause.' },
    });
    expect(res.status).toBe(201);
    const after = (await res.json()) as typeof note & { note: string };
    expect(after).toMatchObject({
      status: 'identified',
      impact: 'outage',
      note: 'Found the cause.',
    });
    expect(after.updates.map((u) => u.body)).toEqual(['Found the cause.', 'Pushes arrive late.']);
    // An update without an impact keeps the current one.
    const kept = (await (
      await send(`/${note.id}/updates`, { body: { status: 'monitoring', body: 'Watching.' } })
    ).json()) as typeof note;
    expect(kept).toMatchObject({ status: 'monitoring', impact: 'outage' });
    expect(await audits(note.id)).toEqual([
      'status.incident.open',
      'status.incident.update',
      'status.incident.update',
    ]);
  });

  it('a resolving update resolves the note with one resolve audit row, and a closed note takes no update', async () => {
    const note = await open();
    const done = (await (
      await send(`/${note.id}/updates`, { body: { status: 'resolved', body: 'Fixed.' } })
    ).json()) as { status: string; resolvedAt: number; updatedAt: number };
    expect(done.status).toBe('resolved');
    expect(done.resolvedAt).toBe(done.updatedAt);
    expect((await audits(note.id)).filter((a) => a === 'status.incident.resolve')).toHaveLength(1);
    await expectProblem(
      await send(`/${note.id}/updates`, { body: { status: 'monitoring', body: 'Again.' } }),
      409,
      'INCIDENT_RESOLVED',
    );
    // The resolve endpoint on a resolved note writes nothing.
    expect((await send(`/${note.id}/resolve`)).status).toBe(200);
    expect((await audits(note.id)).filter((a) => a === 'status.incident.resolve')).toHaveLength(1);
  });

  it('rolls an update back when its audit fails', async () => {
    const note = await open();
    await run(
      env.DB,
      `CREATE TRIGGER incident_update_audit_fails BEFORE INSERT ON audit_log WHEN NEW.action = 'status.incident.update'
       BEGIN SELECT RAISE(ABORT, 'audit down'); END`,
    );
    try {
      expect(
        (await send(`/${note.id}/updates`, { body: { status: 'identified', body: 'x' } })).status,
      ).toBeGreaterThanOrEqual(500);
    } finally {
      await run(env.DB, 'DROP TRIGGER incident_update_audit_fails');
    }
    expect(
      await first(
        env.DB,
        "SELECT id FROM status_incidents WHERE id = ? AND status = 'investigating'",
        [note.id],
      ),
    ).not.toBeNull();
    expect(
      await all(env.DB, 'SELECT id FROM status_incident_updates WHERE incident_id = ?', [note.id]),
    ).toHaveLength(1);
  });

  it('a resolve racing another update at the same instant still closes the note', async () => {
    const ctx = createServiceContext(base, { clock: new ManualClock(1_800_000_000_000) });
    const actor = { type: 'user', id: 'u1' } as const;
    const note = await open();
    await Promise.allSettled([
      postUpdate(ctx, actor, note.id, { status: 'monitoring', body: 'Watching.' }),
      postUpdate(ctx, actor, note.id, { status: 'resolved', body: 'Fixed.' }),
    ]);
    const row = await first<{ status: string; resolved_at: number | null }>(
      env.DB,
      'SELECT status, resolved_at FROM status_incidents WHERE id = ?',
      [note.id],
    );
    expect(row?.status).toBe('resolved');
    expect(row?.resolved_at).not.toBeNull();
    const times = await all<{ posted_at: number }>(
      env.DB,
      'SELECT posted_at FROM status_incident_updates WHERE incident_id = ?',
      [note.id],
    );
    expect(new Set(times.map((r) => r.posted_at)).size).toBe(times.length);
  });

  it('holds 50 updates at most', async () => {
    await seedNote(env.DB, { id: 'full', startedAt: 1000 });
    for (let i = 2; i <= 50; i++)
      await run(
        env.DB,
        `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at) VALUES (?, 'full', 'monitoring', 'notice', 'n', ?)`,
        [`full-u${String(i).padStart(2, '0')}`, 1000 + i],
      );
    await expectProblem(
      await send('/full/updates', { body: { status: 'monitoring', body: 'One more.' } }),
      409,
      'INCIDENT_UPDATES_FULL',
    );
    // The closing update still fits, by update and by the resolve endpoint.
    const done = await send('/full/resolve');
    expect(done.status).toBe(200);
    expect(await done.json()).toMatchObject({ status: 'resolved' });
    expect(
      await all(env.DB, 'SELECT id FROM status_incident_updates WHERE incident_id = ?', ['full']),
    ).toHaveLength(51);
  });

  it('resolves with an update at the cap', async () => {
    await seedNote(env.DB, { id: 'cap', startedAt: 1000 });
    for (let i = 2; i <= 50; i++)
      await run(
        env.DB,
        `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at) VALUES (?, 'cap', 'monitoring', 'notice', 'n', ?)`,
        [`cap-u${String(i).padStart(2, '0')}`, 1000 + i],
      );
    const res = await send('/cap/updates', { body: { status: 'resolved', body: 'Fixed.' } });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ status: 'resolved' });
  });

  it('resolve takes no body, an empty JSON body, or {}', async () => {
    const post = (id: string, headers: Record<string, string>, body?: string) =>
      app.request(
        `/api/v1/status/incidents/${id}/resolve`,
        {
          method: 'POST',
          headers: { ...fake.admin(), ...headers },
          ...(body === undefined ? {} : { body }),
        },
        base,
      );
    const a = await open();
    expect((await post(a.id, {})).status).toBe(200);
    const b = await open();
    expect((await post(b.id, { 'content-type': 'application/json' }, '')).status).toBe(200);
    const c = await open();
    const res = await post(c.id, { 'content-type': 'application/json' }, '{}');
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: 'resolved' });
    const d = await open();
    const named = await post(d.id, { 'content-type': 'application/json' }, '{"body":"Done."}');
    expect(((await named.json()) as { updates: { body: string }[] }).updates[0]?.body).toBe(
      'Done.',
    );
  });

  it('the trigger keeps the note equal to its latest update, and aborts an insert on a closed note', async () => {
    await seedNote(env.DB, { id: 't1', startedAt: 1000, impact: 'degraded', resolvedAt: 3000 });
    const row = await first<Record<string, unknown>>(
      env.DB,
      'SELECT status, impact, updated_at, resolved_at FROM status_incidents WHERE id = ?',
      ['t1'],
    );
    expect(row).toEqual({
      status: 'resolved',
      impact: 'degraded',
      updated_at: 3000,
      resolved_at: 3000,
    });
    await expect(
      run(
        env.DB,
        `INSERT INTO status_incident_updates (id, incident_id, status, impact, body, posted_at) VALUES ('late', 't1', 'monitoring', 'notice', 'n', 4000)`,
      ),
    ).rejects.toThrow();
    await expect(
      run(env.DB, "UPDATE status_incidents SET status = 'resolved' WHERE id = 'nope'"),
    ).resolves.toBeDefined();
    // A resolved note without a resolved time (or the reverse) is refused by the table.
    await expect(
      run(env.DB, "UPDATE status_incidents SET resolved_at = NULL WHERE id = 't1'"),
    ).rejects.toThrow();
  });
});

describe('incident audience', () => {
  it('targets named orgs, and the kind never changes', async () => {
    const a = await makeOrg(f, { name: 'Zephyr Gym' });
    const b = await makeOrg(f, { name: 'Quartz Studio' });
    const note = await open({ audience: { kind: 'orgs', orgIds: [a.id] } });
    const list = (await (await send('', { method: 'GET' })).json()) as {
      items: { id: string; audience: string; orgs: { id: string; name: string }[] }[];
    };
    expect(list.items[0]).toMatchObject({
      audience: 'orgs',
      orgs: [{ id: a.id, name: 'Zephyr Gym' }],
    });
    const changed = (await (
      await send(`/${note.id}`, { method: 'PATCH', body: { orgIds: [b.id] } })
    ).json()) as { orgs: { id: string }[] };
    expect(changed.orgs.map((o) => o.id)).toEqual([b.id]);
    expect(await audits(note.id)).toContain('status.incident.targets');
    const detail = await first<{ detail: string }>(
      env.DB,
      "SELECT detail FROM audit_log WHERE target_id = ? AND action = 'status.incident.targets'",
      [note.id],
    );
    expect(JSON.parse(detail?.detail ?? '{}')).toEqual({ added: [b.id], removed: [a.id] });
    // A platform-wide note cannot be given targets.
    const wide = await open();
    await expectProblem(
      await send(`/${wide.id}`, { method: 'PATCH', body: { orgIds: [a.id] } }),
      409,
      'INCIDENT_AUDIENCE_FIXED',
    );
    await expectProblem(
      await send('', {
        body: {
          title: 't',
          note: 'n',
          impact: 'notice',
          audience: { kind: 'orgs', orgIds: ['nope'] },
        },
      }),
      422,
      'ORG_NOT_FOUND',
    );
    expect(
      (
        await send('', {
          body: { title: 't', note: 'n', impact: 'notice', audience: { kind: 'orgs', orgIds: [] } },
        })
      ).status,
    ).toBe(422);
  });

  it("reserves 'plans': no reader returns such a note", async () => {
    await seedNote(env.DB, { id: 'plans1', startedAt: 1000, audience: 'plans' });
    const list = (await (await send('', { method: 'GET' })).json()) as { items: { id: string }[] };
    expect(list.items.map((i) => i.id)).not.toContain('plans1');
    await expectProblem(
      await send('/plans1/updates', { body: { status: 'monitoring', body: 'x' } }),
      404,
      'INCIDENT_NOT_FOUND',
    );
    await expectProblem(await send('/plans1/withdraw'), 404, 'INCIDENT_NOT_FOUND');
  });
});

describe('incident withdraw', () => {
  it('hides the note once, audits once, and closes every edit', async () => {
    const note = await open();
    const res = await send(`/${note.id}/withdraw`);
    expect(res.status).toBe(200);
    const first1 = (await res.json()) as { withdrawnAt: number };
    expect(first1.withdrawnAt).toBeGreaterThan(0);
    const again = (await (await send(`/${note.id}/withdraw`)).json()) as { withdrawnAt: number };
    expect(again.withdrawnAt).toBe(first1.withdrawnAt);
    expect((await audits(note.id)).filter((a) => a === 'status.incident.withdraw')).toHaveLength(1);
    await expectProblem(
      await send(`/${note.id}/updates`, { body: { status: 'monitoring', body: 'x' } }),
      409,
      'INCIDENT_WITHDRAWN',
    );
    await expectProblem(
      await send(`/${note.id}`, { method: 'PATCH', body: { title: 'New' } }),
      409,
      'INCIDENT_EDIT_CLOSED',
    );
    await expectProblem(await send('/missing/withdraw'), 404, 'INCIDENT_NOT_FOUND');
    // The admin list still shows it, marked.
    const list = (await (await send('', { method: 'GET' })).json()) as {
      items: { id: string; withdrawnAt: number | null }[];
    };
    expect(list.items.find((i) => i.id === note.id)?.withdrawnAt).toBe(first1.withdrawnAt);
  });
});
