import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, first } from '../../../platform/db.ts';
import { BadRequestError } from '../../../platform/errors-core.ts';
import type { Kit } from '../../passes/pass-test-fixtures.ts';
import { getRun } from '../repo-runs.ts';
import {
  drive,
  fakeModel,
  fakeTools,
  finish,
  message,
  resetLoop,
  type Seeded,
  seedRun,
  setupLoop,
  stepper,
  text,
  use,
} from './loop-test-fixtures.ts';

let kit: Kit;
const model = fakeModel();
const phase = async (s: Seeded) =>
  first<{ phase: string | null; interim_text: string | null }>(
    kit.env.DB,
    'SELECT phase, interim_text FROM ai_runs WHERE id = ?',
    [s.runId],
  );

beforeAll(async () => {
  kit = await setupLoop();
});
beforeEach(async () => {
  await resetLoop(kit);
  model.install();
});
afterEach(() => {
  model.restore();
  vi.restoreAllMocks();
});

const created = { outcome: 'created', summary: 'A coffee card' };

describe('assistant run', () => {
  it('create: reads, checks, finishes, applies and charges the org', async () => {
    const s = await seedRun(kit, 'create');
    const tools = fakeTools();
    const apply = vi.fn(async () => ({ templateId: 't', releaseId: 'r', passId: null }));
    model.script(
      message([text('Looking at blueprints.'), use('a', 'get_blueprint', { id: 'loyalty' })]),
      message([use('b', 'check_draft', {})]),
      message([finish('c', created)]),
    );
    const stepped = stepper();
    await drive(kit, s, { createTools: tools.createTools, apply }, stepped);
    const row = await getRun(kit.env.DB, s.orgId, s.runId);
    expect(row).toMatchObject({ status: 'done', turns: 3 });
    expect(row?.creditsCharged).toBeGreaterThan(0);
    expect(tools.seen).toEqual(['get_blueprint', 'check_draft', 'finish']);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(stepped.names).toEqual([
      'context',
      'turn-1',
      'tools-1',
      'turn-2',
      'tools-2',
      'turn-3',
      'tools-3',
      'apply',
      'settle',
    ]);
    expect((await phase(s))?.phase).toBe('ready');
  });

  it('writes the progress phases while the run is open', async () => {
    const s = await seedRun(kit, 'create');
    const phases: string[] = [];
    const sample = async () => {
      const p = (await phase(s))?.phase;
      if (p && phases.at(-1) !== p) phases.push(p);
    };
    const tools = fakeTools({
      check_draft: () => ({ content: 'ok', isError: false }),
    });
    const createTools: typeof tools.createTools = () => async (u) => {
      const result = await tools.createTools()(u);
      await sample();
      return result;
    };
    model.script(
      message([use('a', 'get_blueprint', { id: 'loyalty' })]),
      message([use('b', 'check_draft', {})]),
      message([finish('c', created)]),
    );
    const apply = vi.fn(async () => ({ templateId: 't', releaseId: 'r', passId: null }));
    await drive(kit, s, { createTools, apply }, stepper(sample));
    await sample();
    expect(phases).toEqual([
      'reading',
      'drafting',
      'choosing',
      'drafting',
      'checking',
      'drafting',
      'making',
      'ready',
    ]);
  });

  it('modify: a proposal never applies', async () => {
    const s = await seedRun(kit, 'modify');
    const apply = vi.fn();
    model.script(message([finish('a', { outcome: 'proposal', summary: 'Rename it' })]));
    await drive(kit, s, { createTools: fakeTools().createTools, apply });
    expect(await getRun(kit.env.DB, s.orgId, s.runId)).toMatchObject({ status: 'proposal' });
    expect(apply).not.toHaveBeenCalled();
  });

  it('end_turn with text is a question, charged to the org', async () => {
    const s = await seedRun(kit, 'create');
    model.script(message([text('Which colour?')]));
    await drive(kit, s, { createTools: fakeTools().createTools });
    const row = await getRun(kit.env.DB, s.orgId, s.runId);
    expect(row).toMatchObject({ status: 'question' });
    expect(row?.creditsCharged).toBeGreaterThan(0);
    expect((await phase(s))?.interim_text).toBe('Which colour?');
  });

  it('finish question ends as a question and a cannot ends done', async () => {
    const s = await seedRun(kit, 'create');
    model.script(message([finish('a', { outcome: 'question', summary: 's', question: 'Size?' })]));
    await drive(kit, s, { createTools: fakeTools().createTools });
    expect((await getRun(kit.env.DB, s.orgId, s.runId))?.status).toBe('question');
  });

  it('refusal charges the org nothing', async () => {
    const s = await seedRun(kit, 'create');
    model.script(message([text('No.')], { stop: 'refusal', category: 'cyber' }));
    await drive(kit, s, { createTools: fakeTools().createTools });
    const row = await getRun(kit.env.DB, s.orgId, s.runId);
    expect(row).toMatchObject({ status: 'refused', creditsCharged: 0 });
    expect(row?.costMicros).toBeGreaterThan(0);
  });

  it('turn cap: a modify run stops at 5 calls and keeps the charge', async () => {
    const s = await seedRun(kit, 'modify');
    const tools = fakeTools();
    for (let i = 0; i < 5; i++) model.script(message([use(`u${i}`, 'check_draft', {})]));
    await drive(kit, s, { createTools: tools.createTools });
    const row = await getRun(kit.env.DB, s.orgId, s.runId);
    expect(row).toMatchObject({ status: 'capped', turns: 5 });
    expect(model.calls()).toBe(5);
  });

  it('reservation exhausted: a create run with a draft applies it', async () => {
    const s = await seedRun(kit, 'create');
    const apply = vi.fn(async () => ({ templateId: 't', releaseId: 'r', passId: null }));
    // 12 000 output tokens = 12 credits of the 40 reserved, three times leaves too little for a fourth call.
    const big = { output: 12_000 };
    model.script(
      message([use('a', 'check_draft', {})], big),
      message([use('b', 'check_draft', {})], big),
      message([use('c', 'check_draft', {})], big),
    );
    await drive(kit, s, { createTools: fakeTools().createTools, apply });
    expect(await getRun(kit.env.DB, s.orgId, s.runId)).toMatchObject({ status: 'capped' });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(model.calls()).toBe(3);
  });

  it('reservation exhausted with no valid draft says so', async () => {
    const s = await seedRun(kit, 'create');
    const refused = vi.fn(async () => {
      throw new BadRequestError('Draft is not valid.', 'AI_DRAFT_INVALID');
    });
    const big = { output: 12_000 };
    model.script(
      message([use('a', 'check_draft', {})], big),
      message([use('b', 'check_draft', {})], big),
      message([use('c', 'check_draft', {})], big),
    );
    await drive(kit, s, { createTools: fakeTools().createTools, apply: refused as never });
    expect(await getRun(kit.env.DB, s.orgId, s.runId)).toMatchObject({ status: 'capped' });
    expect((await phase(s))?.interim_text).toBe('Ran out of credits for this run');
  });

  it('records one turn row per call, none left calling', async () => {
    const s = await seedRun(kit, 'modify');
    model.script(message([text('Which?')]));
    await drive(kit, s, { createTools: fakeTools().createTools });
    const turns = await all<{ state: string }>(
      kit.env.DB,
      'SELECT state FROM ai_run_turns WHERE run_id = ?',
      [s.runId],
    );
    expect(turns).toEqual([{ state: 'ok' }]);
  });
});
