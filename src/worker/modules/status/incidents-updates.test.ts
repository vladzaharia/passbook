import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { seedNote } from './incident-test-fixtures.ts';
import { editIncident, editUpdate } from './incidents-edit.ts';
import { openIncident } from './incidents.ts';

const fake = fakeAuth();
const app = createApp({ stores: fake.stores });
let base: AppEnv;
let f: ReturnType<typeof fixtures>;
beforeAll(async () => {
  base = await makeEnv();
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

describe('the org-name guard', () => {
  it('refuses an org name in the title or any update, as a whole word and in any case', async () => {
    await makeOrg(f, { name: 'Jane Doe' });
    await makeOrg(f, { name: 'Zed' });
    const bad = await send('', {
      body: { title: 'Issue for jane doe', note: 'n', impact: 'notice' },
    });
    expect(bad.status).toBe(422);
    const problem = (await bad.json()) as {
      code: string;
      issues: { path: string; message: string }[];
    };
    expect(problem.code).toBe('INCIDENT_NAMES_ORG');
    expect(problem.issues[0]).toMatchObject({ path: 'title' });
    expect(problem.issues[0]?.message).toContain('Jane Doe');
    await expectProblem(
      await send('', { body: { title: 't', note: 'Hit Jane Doe, too.', impact: 'notice' } }),
      422,
      'INCIDENT_NAMES_ORG',
    );
    // Not a whole word, and names under four characters, pass.
    expect(
      (await send('', { body: { title: 'Jane Doerr', note: 'Zed is fine.', impact: 'notice' } }))
        .status,
    ).toBe(201);
    const note = await open();
    await expectProblem(
      await send(`/${note.id}/updates`, {
        body: { status: 'identified', body: 'JANE DOE affected.' },
      }),
      422,
      'INCIDENT_NAMES_ORG',
    );
    expect(
      await all(env.DB, 'SELECT id FROM status_incident_updates WHERE body LIKE ?', ['%JANE DOE%']),
    ).toEqual([]);
  });

  it('lets a single-org note name its own org, and no other', async () => {
    const own = await makeOrg(f, { name: 'Maple Fitness' });
    const other = await makeOrg(f, { name: 'Birch Yoga' });
    expect(
      (
        await send('', {
          body: {
            title: 'Maple Fitness scanners',
            note: 'n',
            impact: 'notice',
            audience: { kind: 'orgs', orgIds: [own.id] },
          },
        })
      ).status,
    ).toBe(201);
    await expectProblem(
      await send('', {
        body: {
          title: 'Birch Yoga scanners',
          note: 'n',
          impact: 'notice',
          audience: { kind: 'orgs', orgIds: [own.id] },
        },
      }),
      422,
      'INCIDENT_NAMES_ORG',
    );
    await expectProblem(
      await send('', {
        body: {
          title: 'Maple Fitness scanners',
          note: 'n',
          impact: 'notice',
          audience: { kind: 'orgs', orgIds: [own.id, other.id] },
        },
      }),
      422,
      'INCIDENT_NAMES_ORG',
    );
    // Widening a note that names its org is refused too.
    const named = (await (
      await send('', {
        body: {
          title: 'Maple Fitness door',
          note: 'n',
          impact: 'notice',
          audience: { kind: 'orgs', orgIds: [own.id] },
        },
      })
    ).json()) as { id: string };
    await expectProblem(
      await send(`/${named.id}`, { method: 'PATCH', body: { orgIds: [own.id, other.id] } }),
      422,
      'INCIDENT_NAMES_ORG',
    );
  });
});

describe('incident edits', () => {
  const clock = new ManualClock(1_800_000_000_000);
  const ctx = () => createServiceContext(base, { clock });
  const actor = { type: 'user', id: 'u1' } as const;
  const input = {
    title: 'Slow',
    note: 'Slow.',
    component: null,
    impact: 'notice',
    status: 'investigating',
    audience: { kind: 'all' },
  } as const;

  it('edit the title while open and for a day after resolve, then close; bodies close a day after posting', async () => {
    const note = await openIncident(ctx(), actor, input);
    const renamed = await editIncident(ctx(), actor, note.id, { title: 'Slower' });
    expect(renamed).toMatchObject({ title: 'Slower', titleEditedAt: clock.now() });
    const body = note.updates[0]?.id ?? '';
    const edited = await editUpdate(ctx(), actor, note.id, body, { body: 'Slow, fixing.' });
    expect(edited.updates[0]).toMatchObject({ body: 'Slow, fixing.', editedAt: clock.now() });
    expect(await audits(note.id)).toEqual([
      'status.incident.open',
      'status.incident.edit',
      'status.incident.update.edit',
    ]);
    clock.advance(25 * 3_600_000);
    await expect(editUpdate(ctx(), actor, note.id, body, { body: 'Late.' })).rejects.toMatchObject({
      code: 'INCIDENT_EDIT_CLOSED',
    });
    // Still open: the title can change.
    await editIncident(ctx(), actor, note.id, { title: 'Still slow' });
    const { resolveIncident } = await import('./incidents.ts');
    await resolveIncident(ctx(), actor, note.id);
    await editIncident(ctx(), actor, note.id, { title: 'Was slow' });
    clock.advance(25 * 3_600_000);
    await expect(editIncident(ctx(), actor, note.id, { title: 'Too late' })).rejects.toMatchObject({
      code: 'INCIDENT_EDIT_CLOSED',
    });
  });
});
