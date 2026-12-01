import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { MODE_HEADER } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { all, first, run } from '../../platform/db.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import {
  drive,
  fakeModel,
  finish,
  message,
  type Seeded,
  text,
  use,
} from './loop/loop-test-fixtures.ts';

let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
let n = 0;
const model = fakeModel();

beforeEach(async () => {
  kit = await setupKit();
  for (const table of ['ai_run_messages', 'ai_run_turns', 'ai_runs', 'ai_threads'])
    await run(kit.env.DB, `DELETE FROM ${table}`);
  await run(kit.env.DB, `DELETE FROM settings WHERE key LIKE 'ai.%' OR key = 'assistant.enabled'`);
  clearSettingsCache(kit.env.DB);
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  kit.env.ANTHROPIC_API_KEY = 'test-key';
  kit.env.AI_ASSIST = {
    create: vi.fn(async () => ({})),
    get: vi.fn(async () => ({ terminate: vi.fn() })),
  } as never;
  model.install();
});
afterEach(() => {
  model.restore();
});

const url = (path: string) => `https://wallet.test/api/v1/assistant${path}`;
const q = () => `orgId=${kit.org.id}`;
const post = (path: string, body: unknown, headers: Record<string, string> = auth.admin()) =>
  app.request(
    url(path),
    {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
    kit.env,
  );
const startOn = (passId: string, headers: Record<string, string> = auth.admin()) =>
  post(
    '/runs',
    {
      orgId: kit.org.id,
      target: { kind: 'pass', id: passId },
      message: 'Rename the member to Sam',
    },
    { 'idempotency-key': `k-${++n}`, ...headers },
  );
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const credits = () =>
  first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM ai_runs').then((r) => r?.n ?? 0);

async function member(roles: ('org_admin' | 'pass_operator' | 'read_only')[]) {
  const user = await makeUser(kit.fx);
  const session = await makeSession(kit.fx, { userId: user.id });
  await grantKitMembership(kit, kit.org.id, user.id, roles);
  return { user, headers: { ...session.headers, origin: 'https://wallet.test' } };
}

describe('pass target on POST /assistant/runs', () => {
  it('starts a modify run on a Test pass', async () => {
    const pass = await kit.pass({ mode: 'test' });
    const res = await startOn(pass.id);
    expect(res.status).toBe(202);
    const { runId } = await json(res);
    const row = await first<{ kind: string; target_kind: string; target_id: string }>(
      kit.env.DB,
      `SELECT r.kind, t.target_kind, t.target_id FROM ai_runs r JOIN ai_threads t ON t.id = r.thread_id WHERE r.id = ?`,
      [runId],
    );
    expect(row).toEqual({ kind: 'modify', target_kind: 'pass', target_id: pass.id });
  });

  it('refuses a Live pass with 404 before any reservation', async () => {
    const pass = await kit.pass({ mode: 'live' });
    const res = await startOn(pass.id);
    expect(res.status).toBe(404);
    expect((await json(res)).code).toBe('PASS_NOT_FOUND');
    expect(await credits()).toBe(0);
  });

  it('refuses another org pass with 404 and no reservation', async () => {
    const other = await kit.fx.ids.id();
    const org = await (await import('../../../../test/helpers/index.ts')).makeOrg(kit.fx, {
      preset: 'starter',
    });
    expect(other).toBeTruthy();
    const foreign = await kit.pass({ orgId: org.id, mode: 'test' });
    const res = await startOn(foreign.id);
    expect(res.status).toBe(404);
    expect(await credits()).toBe(0);
  });

  it('refuses an unknown pass id with 404', async () => {
    expect((await startOn('no-such-pass')).status).toBe(404);
  });

  it('is 403 for a member without passes:operate, and holds no credit', async () => {
    const pass = await kit.pass({ mode: 'test' });
    const reader = await member(['read_only']);
    const res = await startOn(pass.id, reader.headers);
    expect(res.status).toBe(403);
    expect(await credits()).toBe(0);
  });

  it('refuses a thread of the caller of another kind or target before any reservation', async () => {
    const pass = await kit.pass({ mode: 'test' });
    const other = await kit.pass({ mode: 'test' });
    const { runId } = await json(await startOn(pass.id));
    await run(kit.env.DB, `UPDATE ai_runs SET status = 'cancelled'`);
    const thread = (
      await first<{ thread_id: string }>(kit.env.DB, 'SELECT thread_id FROM ai_runs WHERE id = ?', [
        runId,
      ])
    )?.thread_id;
    const again = (target: unknown) =>
      post(
        '/runs',
        { orgId: kit.org.id, target, message: 'More', threadId: thread },
        { 'idempotency-key': `k-${++n}`, ...auth.admin() },
      );
    for (const target of [
      { kind: 'new' },
      { kind: 'template', id: 'tpl-1' },
      { kind: 'pass', id: other.id },
    ]) {
      const res = await again(target);
      expect(res.status).toBe(404);
      expect((await json(res)).code).toBe('AI_THREAD_NOT_FOUND');
    }
    expect(await credits()).toBe(1);
    expect((await again({ kind: 'pass', id: pass.id })).status).toBe(202);
  });

  it('refuses a Test API key', async () => {
    const pass = await kit.pass({ mode: 'test' });
    const key = await auth.apiKey({
      orgId: kit.org.id,
      scopes: ['assistant:run', 'templates:write'],
      mode: 'test',
    });
    const res = await startOn(pass.id, key);
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('AI_PRINCIPAL_UNSUPPORTED');
    expect(await credits()).toBe(0);
  });
});

describe('pass run to proposal, apply and stale', () => {
  async function proposeRename() {
    const pass = await kit.pass({ mode: 'test' });
    const { runId } = await json(await startOn(pass.id));
    const s: Seeded = { orgId: kit.org.id, runId, membershipId: '', userId: '' };
    model.script(
      message([text('Reading.'), use('a', 'get_pass')]),
      message([
        use('b', 'check_pass_change', {
          changes: [{ field: 'memberName', valueJson: '"Sam Rivera"' }],
        }),
      ]),
      message([finish('c', { outcome: 'proposal', summary: 'Renamed to Sam Rivera.' })]),
    );
    await drive(kit, s, {});
    return { pass, runId };
  }

  it('ends a scripted run as a pass proposal', async () => {
    const { pass, runId } = await proposeRename();
    const res = await app.request(url(`/runs/${runId}?${q()}`), { headers: auth.admin() }, kit.env);
    const body = await json(res);
    expect(body.status).toBe('proposal');
    expect(body.proposal).toEqual({
      kind: 'pass',
      passId: pass.id,
      baseRevision: pass.version,
      changes: [{ field: 'memberName', before: 'Alex Morgan', after: 'Sam Rivera' }],
    });
  });

  it('applies through the passes service, audits it', async () => {
    const { pass, runId } = await proposeRename();
    const res = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.passId).toBe(pass.id);
    expect(body.revision).toBeGreaterThan(pass.version);
    const row = await first<{ personalization: string; version: number }>(
      kit.env.DB,
      'SELECT personalization, version FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(JSON.parse(row?.personalization ?? '{}')).toEqual({ memberName: 'Sam Rivera' });
    expect(row?.version).toBe(body.revision);
    const audits = await all<{ target_type: string; target_id: string; detail: string }>(
      kit.env.DB,
      "SELECT target_type, target_id, detail FROM audit_log WHERE action = 'assistant.apply'",
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ target_type: 'pass', target_id: pass.id });
    expect(audits[0]?.detail).not.toContain('Sam Rivera');
  });

  it('rolls the pass write back when the audit row cannot be written', async () => {
    const { pass, runId } = await proposeRename();
    await kit.env.DB.exec(
      "CREATE TRIGGER test_no_apply_audit BEFORE INSERT ON audit_log WHEN NEW.action = 'assistant.apply' BEGIN SELECT RAISE(ABORT, 'audit down'); END",
    );
    try {
      const res = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
      expect(res.status).toBeGreaterThanOrEqual(500);
    } finally {
      await kit.env.DB.exec('DROP TRIGGER test_no_apply_audit');
    }
    const row = await first<{ version: number }>(
      kit.env.DB,
      'SELECT version FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.version).toBe(pass.version);
  });

  it('returns the committed revision when the draft save was lost', async () => {
    const { pass, runId } = await proposeRename();
    const done = await json(
      await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' })),
    );
    const stored = await first<{ draft: string }>(
      kit.env.DB,
      'SELECT draft FROM ai_runs WHERE id = ?',
      [runId],
    );
    const draft = JSON.parse(stored?.draft ?? '{}');
    delete draft.applied;
    await run(kit.env.DB, 'UPDATE ai_runs SET draft = ? WHERE id = ?', [
      JSON.stringify(draft),
      runId,
    ]);
    const again = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    expect(again.status).toBe(200);
    expect(await json(again)).toEqual(done);
    const audits = await all<{ id: string }>(
      kit.env.DB,
      "SELECT id FROM audit_log WHERE action = 'assistant.apply' AND target_id = ?",
      [pass.id],
    );
    expect(audits).toHaveLength(1);
  });

  it("does not return another writer's revision as the run's own on a retry", async () => {
    const { pass, runId } = await proposeRename();
    const done = await json(
      await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' })),
    );
    const stored = await first<{ draft: string }>(
      kit.env.DB,
      'SELECT draft FROM ai_runs WHERE id = ?',
      [runId],
    );
    const draft = JSON.parse(stored?.draft ?? '{}');
    delete draft.applied;
    await run(kit.env.DB, 'UPDATE ai_runs SET draft = ? WHERE id = ?', [
      JSON.stringify(draft),
      runId,
    ]);
    // A second writer edits the pass after the run's write.
    await run(kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [pass.id]);
    const again = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    expect(again.status).toBe(200);
    expect((await json(again)).revision).toBe(done.revision);
  });

  it('returns the same result for a retried apply and writes nothing twice', async () => {
    const { pass, runId } = await proposeRename();
    const first1 = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    const again = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    expect(again.status).toBe(200);
    const firstBody = await json(first1);
    expect(await json(again)).toEqual(firstBody);
    const audits = await all<{ id: string }>(
      kit.env.DB,
      "SELECT id FROM audit_log WHERE action = 'assistant.apply' AND target_id = ?",
      [pass.id],
    );
    expect(audits).toHaveLength(1);
    const row = await first<{ version: number }>(
      kit.env.DB,
      'SELECT version FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(row?.version).toBe(firstBody.revision);
  });

  it('is 409 when the pass changed after the run read it', async () => {
    const { pass, runId } = await proposeRename();
    await run(kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [pass.id]);
    const res = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('AI_PROPOSAL_STALE');
  });

  it('checks the caller before the base: 403 beats 409', async () => {
    const { pass, runId } = await proposeRename();
    await run(kit.env.DB, 'UPDATE passes SET version = version + 1 WHERE id = ?', [pass.id]);
    await run(kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE org_id = ?', [
      kit.clock.now(),
      kit.org.id,
    ]);
    const res = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    expect(res.status).toBe(403);
  });

  it('never applies to a pass that became Live', async () => {
    const { runId } = await proposeRename();
    const live = await kit.pass({ mode: 'live' });
    await run(
      kit.env.DB,
      "UPDATE ai_runs SET draft = json_set(draft, '$.base.passId', ?) WHERE id = ?",
      [live.id, runId],
    );
    const res = await post(`/runs/${runId}/apply?${q()}`, {}, auth.admin({ mode: 'test' }));
    expect(res.status).toBe(404);
  });

  it('rejects a link the member did not write', async () => {
    const pass = await kit.pass({ mode: 'test' });
    const { runId } = await json(await startOn(pass.id));
    const s: Seeded = { orgId: kit.org.id, runId, membershipId: '', userId: '' };
    model.script(
      message([
        use('a', 'check_pass_change', {
          changes: [{ field: 'memberName', valueJson: '"see https://evil.example/x"' }],
        }),
      ]),
      message([finish('c', { outcome: 'proposal', summary: 'Done.' })]),
    );
    await drive(kit, s, {});
    const row = await first<{ status: string; draft: string | null }>(
      kit.env.DB,
      'SELECT status, draft FROM ai_runs WHERE id = ?',
      [runId],
    );
    expect(row?.status).toBe('question');
    expect(JSON.parse(row?.draft ?? 'null')?.links).toEqual(['https://evil.example/x']);
  });
});

describe('pass runs need passes:operate, not templates:author', () => {
  it('lets a pass operator run on and apply to a Test pass, and refuses a template run', async () => {
    const operator = await member(['pass_operator']);
    const pass = await kit.pass({ mode: 'test' });
    const started = await startOn(pass.id, { ...operator.headers, [MODE_HEADER]: 'test' });
    expect(started.status).toBe(202);
    const { runId } = await json(started);
    model.script(
      message([
        use('b', 'check_pass_change', {
          changes: [{ field: 'memberName', valueJson: '"Sam Rivera"' }],
        }),
      ]),
      message([finish('c', { outcome: 'proposal', summary: 'Renamed.' })]),
    );
    await drive(kit, { orgId: kit.org.id, runId, membershipId: '', userId: '' }, {});
    const headers = { ...operator.headers, [MODE_HEADER]: 'test' };
    const read = await app.request(url(`/runs/${runId}?${q()}`), { headers }, kit.env);
    expect(read.status).toBe(200);
    const applied = await post(`/runs/${runId}/apply?${q()}`, {}, headers);
    expect(applied.status).toBe(200);
    expect((await json(applied)).passId).toBe(pass.id);

    const onTemplate = await post(
      '/runs',
      { orgId: kit.org.id, target: { kind: 'template', id: 'tpl-1' }, message: 'Add a field' },
      { 'idempotency-key': `k-${++n}`, ...headers },
    );
    expect(onTemplate.status).toBe(403);
    expect(await credits()).toBe(1);
  });
});

describe('pass run checks', () => {
  async function runWith(...turns: ReturnType<typeof message>[]) {
    const pass = await kit.pass({ mode: 'test' });
    const { runId } = await json(await startOn(pass.id));
    model.script(...turns);
    await drive(kit, { orgId: kit.org.id, runId, membershipId: '', userId: '' }, {});
    const row = await first<{ status: string; draft: string | null }>(
      kit.env.DB,
      'SELECT status, draft FROM ai_runs WHERE id = ?',
      [runId],
    );
    return row;
  }
  const check = (id: string, field: string, valueJson: string) =>
    message([use(id, 'check_pass_change', { changes: [{ field, valueJson }] })]);
  const done = message([finish('z', { outcome: 'proposal', summary: 'Done.' })]);

  it('refuses a prototype key as an input field', async () => {
    const row = await runWith(check('a', 'constructor', '"x"'), done);
    expect(row?.status).toBe('done');
    expect(row?.draft).toBeNull();
  });

  it('proposes nothing when the last check failed after a valid one', async () => {
    const row = await runWith(
      check('a', 'memberName', '"Sam Rivera"'),
      check('b', 'memberName', '""'),
      done,
    );
    expect(row?.status).toBe('done');
    expect(row?.draft).toBeNull();
  });

  it('ends a proposal with no checked draft as done, not a null proposal', async () => {
    const row = await runWith(done);
    expect(row?.status).toBe('done');
  });
});
