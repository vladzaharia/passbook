import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, fixtures, makeEnv, makeOrg } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { systemClock } from '../../platform/clock.ts';
import { all, first, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { seedNote } from './incident-test-fixtures.ts';

// Runs between the edit's read of the targets and its commit, the window a concurrent request uses.
const between = vi.hoisted(() => ({ hook: null as null | (() => Promise<void>) }));
vi.mock('./repo-targets.ts', async (importActual) => {
  const actual = await importActual<typeof import('./repo-targets.ts')>();
  return {
    ...actual,
    targetIds: async (...args: Parameters<typeof actual.targetIds>) => {
      const ids = await actual.targetIds(...args);
      await between.hook?.();
      return ids;
    },
  };
});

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
  between.hook = null;
  await run(env.DB, 'DELETE FROM status_incidents');
});

const patch = (id: string, body: unknown, headers = fake.admin()) =>
  app.request(
    `/api/v1/status/incidents/${id}`,
    {
      method: 'PATCH',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    base,
  );
const targets = async (id: string) =>
  (
    await all<{ org_id: string }>(
      env.DB,
      'SELECT org_id FROM status_incident_orgs WHERE incident_id = ? ORDER BY org_id',
      [id],
    )
  ).map((r) => r.org_id);
const audits = async (id: string) =>
  all<{ action: string }>(env.DB, 'SELECT action FROM audit_log WHERE target_id = ?', [id]);

describe('incident target edits at commit', () => {
  it('a concurrent add of the same org maps to 409 and writes nothing', async () => {
    const a = await makeOrg(f, { name: 'Zephyr Gym' });
    await seedNote(env.DB, { id: 'n1', title: 'Delay', audience: 'orgs', startedAt: 1 });
    between.hook = async () => {
      await run(
        env.DB,
        'INSERT INTO status_incident_orgs (incident_id, org_id, added_at) VALUES (?, ?, ?)',
        ['n1', a.id, 2],
      );
    };
    await expectProblem(
      await patch('n1', { title: 'Delayed pushes', orgIds: [a.id] }),
      409,
      'INCIDENT_TARGETS_CHANGED',
    );
    expect(await targets('n1')).toEqual([a.id]);
    expect(await audits('n1')).toEqual([]);
    expect(
      (await first<{ title: string }>(env.DB, "SELECT title FROM status_incidents WHERE id = 'n1'"))
        ?.title,
    ).toBe('Delay');
  });

  it('a session revoked after the gate is refused at commit and writes nothing', async () => {
    const a = await makeOrg(f, { name: 'Zephyr Gym' });
    await seedNote(env.DB, { id: 'n2', title: 'Delay', audience: 'orgs', startedAt: 1 });
    between.hook = async () => {
      await run(env.DB, 'UPDATE sessions SET revoked_at = 1');
    };
    const res = await patch('n2', { orgIds: [a.id] });
    expect([401, 403]).toContain(res.status);
    expect(await targets('n2')).toEqual([]);
    expect(await audits('n2')).toEqual([]);
  });
});
