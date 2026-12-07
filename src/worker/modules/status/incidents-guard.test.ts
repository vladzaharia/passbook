import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, fixtures, makeEnv, makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { ManualClock } from '../../platform/clock.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { openIncident } from './incidents.ts';
import { editIncident, editUpdate } from './incidents-edit.ts';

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

  it('never names a personal org to an API key, and still names it to an admin', async () => {
    const owner = await makeUser(f);
    await makeOrg(f, { name: 'Pat Quill', personalUserId: owner.id });
    const body = { title: 'Issue for Pat Quill', note: 'n', impact: 'notice' };
    const asKey = await app.request(
      '/api/v1/status/incidents',
      {
        method: 'POST',
        headers: {
          ...fake.platformKey({ scopes: ['platform:status'] }),
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      },
      base,
    );
    const key = (await asKey.json()) as { code: string; issues: { message: string }[] };
    expect(asKey.status).toBe(422);
    expect(key.code).toBe('INCIDENT_NAMES_ORG');
    expect(JSON.stringify(key)).not.toContain('Pat Quill');
    const asAdmin = (await (await send('', { body })).json()) as { issues: { message: string }[] };
    expect(asAdmin.issues[0]?.message).toContain('Pat Quill');
  });

  it('does not let a common-word org name block an ordinary note', async () => {
    await makeOrg(f, { name: 'Email' });
    await makeOrg(f, { name: 'Wallet' });
    await makeOrg(f, { name: 'Delivery' });
    const res = await send('', {
      body: { title: 'Email delivery delayed', note: 'Wallet outage.', impact: 'degraded' },
    });
    expect(res.status).toBe(201);
  });

  it('catches a name through Unicode variants', async () => {
    await makeOrg(f, { name: "Henry's Gym" });
    await makeOrg(f, { name: 'Strasse Fit' });
    await makeOrg(f, { name: 'Istanbul Club' });
    const cases = [
      'Henry\u2019s Gym',
      'Henry\u2019s\u00a0Gym',
      "Henry's  Gym",
      "Hen\u200bry's Gym",
      "Hen\u00adry's Gym",
      '\uff28enry\u2019s Gym',
      'Stra\u00dfe Fit',
      '\u0130stanbul Club',
      "Cafe\u0301 and henry's gym",
    ];
    for (const title of cases)
      await expectProblem(
        await send('', { body: { title, note: 'n', impact: 'notice' } }),
        422,
        'INCIDENT_NAMES_ORG',
      );
    // NFD text against an NFC name.
    await makeOrg(f, { name: 'Caf\u00e9 Rouge' });
    await expectProblem(
      await send('', { body: { title: 'Cafe\u0301 Rouge', note: 'n', impact: 'notice' } }),
      422,
      'INCIDENT_NAMES_ORG',
    );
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
