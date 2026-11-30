import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, first } from '../../../platform/db.ts';
import type { Kit } from '../../passes/pass-test-fixtures.ts';
import { getRun } from '../repo-runs.ts';
import {
  drive,
  fakeModel,
  fakeTools,
  finish,
  message,
  resetLoop,
  revokeMember,
  type Seeded,
  seedRun,
  setPlatform,
  setupLoop,
  sleeps,
  startedBy,
  startedByOther,
  stepper,
  text,
  upstream,
  use,
} from './loop-test-fixtures.ts';

let kit: Kit;
const model = fakeModel();
const row = (s: Seeded) => getRun(kit.env.DB, s.orgId, s.runId);
const apply = () => vi.fn(async () => ({ templateId: 't', releaseId: 'r', passId: null }));

beforeAll(async () => {
  kit = await setupLoop();
});
beforeEach(async () => {
  await resetLoop(kit);
  sleeps.length = 0;
  model.install();
});
afterEach(() => {
  model.restore();
});

describe('assistant run edges', () => {
  it('kill switch flipping mid-run stops before the next call and charges 0', async () => {
    const s = await seedRun(kit, 'create');
    model.script(message([use('a', 'check_draft', {})]));
    const stepped = stepper(async (name) => {
      if (name === 'tools-1') await setPlatform(kit, 'ai.enabled', false);
    });
    await drive(kit, s, { createTools: fakeTools().createTools }, stepped);
    expect(await row(s)).toMatchObject({ status: 'killed', creditsCharged: 0, turns: 1 });
    expect(model.calls()).toBe(1);
  });

  it('retries a 429 after 2 s and a 529 after 8 s, and pays for the one answer', async () => {
    const s = await seedRun(kit, 'modify');
    model.script(upstream(429), upstream(529), message([text('Which one?')]));
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect(sleeps).toEqual([2000, 8000]);
    expect(await row(s)).toMatchObject({ status: 'question' });
    const turns = await all<{ attempt: number; state: string; cost_micros: number }>(
      kit.env.DB,
      'SELECT attempt, state, cost_micros FROM ai_run_turns WHERE run_id = ? ORDER BY attempt',
      [s.runId],
    );
    expect(turns.map((t) => t.state)).toEqual(['error', 'error', 'ok']);
    expect(turns.filter((t) => t.cost_micros > 0)).toHaveLength(1);
  });

  it('three upstream failures end upstream_error with nothing charged', async () => {
    const s = await seedRun(kit, 'modify');
    model.script(upstream(529), upstream(529), upstream(529));
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect(await row(s)).toMatchObject({ status: 'upstream_error', creditsCharged: 0 });
  });

  it('max_tokens: one continuation, then the second cut-off stops the run', async () => {
    const s = await seedRun(kit, 'modify');
    model.script(
      message([text('Half a thought')], { stop: 'max_tokens' }),
      message([text('and another half')], { stop: 'max_tokens' }),
    );
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect(model.calls()).toBe(2);
    expect(JSON.stringify(model.requests[1]?.messages)).toContain('Continue.');
    expect(await row(s)).toMatchObject({ status: 'capped', turns: 2 });
  });

  it('max_tokens then a finish completes normally', async () => {
    const s = await seedRun(kit, 'modify');
    model.script(
      message([text('Half')], { stop: 'max_tokens' }),
      message([finish('a', { outcome: 'proposal', summary: 'x' })]),
    );
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect(await row(s)).toMatchObject({ status: 'proposal' });
  });

  it('a starter demoted mid-run ends failed, charges 0 and applies nothing', async () => {
    const s = await seedRun(kit, 'create');
    const fn = apply();
    model.script(message([use('a', 'check_draft', {})]));
    const stepped = stepper(async (name) => {
      if (name === 'tools-1') await revokeMember(kit, s);
    });
    await drive(kit, s, { createTools: fakeTools().createTools, apply: fn }, stepped);
    expect(await row(s)).toMatchObject({ status: 'failed', creditsCharged: 0 });
    expect(fn).not.toHaveBeenCalled();
    expect(model.calls()).toBe(1);
  });

  it('a principal left holding only passes:operate stops at the next step, charges 0', async () => {
    const s = await seedRun(kit, 'modify');
    const fn = apply();
    model.script(message([use('a', 'check_draft', {})]));
    const stepped = stepper(async (name) => {
      if (name === 'tools-1') await startedBy(kit, s, 'pass_operator');
    });
    await drive(kit, s, { createTools: fakeTools().createTools, apply: fn }, stepped);
    expect(await row(s)).toMatchObject({ status: 'failed', creditsCharged: 0 });
    expect(fn).not.toHaveBeenCalled();
    expect(model.calls()).toBe(1);
  });

  it('a template author who is not an org admin runs a real tool step', async () => {
    const s = await seedRun(kit, 'create');
    await startedBy(kit, s, 'template_author');
    model.script(
      message([use('a', 'get_blueprint', { id: 'missing' })]),
      message([use('b', 'finish', { outcome: 'cannot', summary: 'No fit.' })]),
    );
    await drive(kit, s, {});
    expect(await row(s)).toMatchObject({ status: 'done' });
    expect(model.calls()).toBe(2);
  });

  it('a key starter with no creator fails closed before the model is called', async () => {
    const s = await seedRun(kit, 'create');
    await startedByOther(kit, s, {
      kind: 'api_key',
      keyId: 'k',
      keyOrgId: s.orgId,
      mode: 'test',
      orgAccessRevision: 1,
    });
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect(await row(s)).toMatchObject({ status: 'failed', creditsCharged: 0 });
    expect(model.calls()).toBe(0);
  });

  it('a platform starter fails closed before the model is called', async () => {
    const s = await seedRun(kit, 'create');
    await startedByOther(kit, s, { kind: 'platform', userId: 'u', userAccessRevision: 0 });
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect(await row(s)).toMatchObject({ status: 'failed', creditsCharged: 0 });
    expect(model.calls()).toBe(0);
  });

  it('a starter revoked before the first step never calls the model', async () => {
    const s = await seedRun(kit, 'create');
    await revokeMember(kit, s);
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect(await row(s)).toMatchObject({ status: 'failed', creditsCharged: 0 });
    expect(model.calls()).toBe(0);
  });

  it('replayed steps neither call the model nor charge nor apply twice', async () => {
    const s = await seedRun(kit, 'create');
    // applyCreate resumes from the run's own draft, so a replayed apply makes nothing twice; the fake does the same.
    const made = new Set<string>();
    const fn = vi.fn(async (_ctx: unknown, scope: { runId: string }) => {
      made.add(scope.runId);
      return { templateId: 't', releaseId: 'r', passId: null };
    });
    const tools = fakeTools();
    model.script(
      message([use('a', 'check_draft', {})]),
      message([finish('b', { outcome: 'created', summary: 'x' })]),
    );
    // Every step body runs twice, as a retried step would.
    const twice = {
      do: async (_name: string, config: unknown, body?: () => Promise<unknown>) => {
        const run = (body ?? config) as () => Promise<unknown>;
        const once = await run();
        expect(await run()).toEqual(once);
        return once;
      },
    };
    await drive(
      kit,
      s,
      { createTools: tools.createTools, apply: fn },
      {
        names: [],
        step: twice as never,
      },
    );
    expect(model.calls()).toBe(2);
    expect(made.size).toBe(1);
    const final = await row(s);
    expect(final).toMatchObject({ status: 'done', turns: 2 });
    const turns = await first<{ n: number; micros: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n, SUM(cost_micros) AS micros FROM ai_run_turns WHERE run_id = ?',
      [s.runId],
    );
    expect(turns?.n).toBe(2);
    expect(final?.costMicros).toBe(turns?.micros);
  });
});
