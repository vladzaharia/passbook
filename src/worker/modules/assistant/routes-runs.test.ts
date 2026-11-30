import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { seedEditableTemplate } from './apply-test-fixtures.ts';

let kit: Kit;
let auth: TenantTestAuth;
let app: ReturnType<typeof createApp>;
let create: ReturnType<typeof vi.fn>;
let terminate: ReturnType<typeof vi.fn>;
let n = 0;

beforeEach(async () => {
  kit = await setupKit();
  for (const table of ['ai_run_messages', 'ai_runs', 'ai_threads'])
    await run(kit.env.DB, `DELETE FROM ${table}`);
  await run(kit.env.DB, `DELETE FROM templates WHERE id IN ('tpl-1', 'tpl-apply')`);
  await run(kit.env.DB, `DELETE FROM org_entitlement_overrides WHERE key = 'templates'`);
  await run(kit.env.DB, `DELETE FROM settings WHERE key LIKE 'ai.%' OR key = 'assistant.enabled'`);
  clearSettingsCache(kit.env.DB);
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  kit.env.ANTHROPIC_API_KEY = 'test-key';
  create = vi.fn(async () => ({}));
  terminate = vi.fn(async () => undefined);
  kit.env.AI_ASSIST = { create, get: vi.fn(async () => ({ terminate })) } as never;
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
const start = (extra: Record<string, unknown> = {}, headers?: Record<string, string>) =>
  post(
    '/runs',
    { orgId: kit.org.id, target: { kind: 'new' }, message: 'A loyalty card', ...extra },
    {
      'idempotency-key': `k-${++n}`,
      ...(headers ?? auth.admin()),
    },
  );
const json = async (res: Response) => (await res.json()) as Record<string, any>;
const runRow = (id: string) =>
  first<Record<string, any>>(kit.env.DB, 'SELECT * FROM ai_runs WHERE id = ?', [id]);

async function member(roles: ('org_admin' | 'pass_operator')[]) {
  const user = await makeUser(kit.fx);
  const session = await makeSession(kit.fx, { userId: user.id });
  await grantKitMembership(kit, kit.org.id, user.id, roles);
  return { user, headers: { ...session.headers, origin: 'https://wallet.test' } };
}

describe('POST /assistant/runs', () => {
  it('starts a run: 202, a tracked operation, a workflow instance', async () => {
    const res = await start();
    expect(res.status).toBe(202);
    const body = await json(res);
    expect(create).toHaveBeenCalledWith({
      id: body.runId,
      params: { orgId: kit.org.id, runId: body.runId },
    });
    const op = await first<{ kind: string }>(
      kit.env.DB,
      'SELECT kind FROM operations WHERE id = ?',
      [body.operationId],
    );
    expect(op?.kind).toBe('assistant.run');
    expect((await runRow(body.runId))?.operation_id).toBe(body.operationId);
  });

  it('is idempotent on the key: one run, the same answer', async () => {
    const headers = { ...auth.admin(), 'idempotency-key': 'same' };
    const a = await json(await start({}, headers));
    const second = await start({}, headers);
    expect(second.status).toBe(202);
    expect(await json(second)).toEqual(a);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('refuses at the rate limit before a reservation', async () => {
    kit.env.RL_AI_RUN = { limit: vi.fn(async () => ({ success: false })) } as never;
    const res = await start();
    expect(res.status).toBe(429);
    expect(create).not.toHaveBeenCalled();
    expect((await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM ai_runs'))?.n).toBe(
      0,
    );
  });

  it('refuses when the assistant is off', async () => {
    delete kit.env.ANTHROPIC_API_KEY;
    const res = await start();
    expect(res.status).toBe(503);
    expect((await json(res)).code).toBe('AI_UNAVAILABLE');
  });

  it('refuses when the platform budget is paused', async () => {
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO settings (scope, key, value, updated_by, updated_at) VALUES ('platform', 'ai.monthlyBudgetUsd', '0', NULL, 1)`,
    );
    clearSettingsCache(kit.env.DB);
    const res = await start();
    expect(res.status).toBe(503);
    expect((await json(res)).code).toBe('AI_BUDGET_PAUSED');
  });

  it('refuses a create at a template limit of 0 and holds no credits', async () => {
    await run(
      kit.env.DB,
      'INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
      [kit.org.id, 'templates', '0', kit.clock.now()],
    );
    const res = await start();
    expect(res.status).toBe(403);
    expect((await json(res)).code).toBe('FEATURE_LIMIT_REACHED');
    expect((await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM ai_runs'))?.n).toBe(
      0,
    );
  });

  it('refuses a key on the read routes: a run is read by its member', async () => {
    const res = await app.request(
      url(`/runs/run-x?${q()}`),
      { headers: await auth.apiKey({ orgId: kit.org.id, scopes: ['templates:read'] }) },
      kit.env,
    );
    expect(res.status).toBe(403);
  });

  it('settles the run and ends the operation when the workflow does not start', async () => {
    create.mockRejectedValueOnce(new Error('down'));
    const res = await start();
    expect(res.status).toBe(503);
    expect((await json(res)).code).toBe('WORKFLOW_START');
    const row = await first<Record<string, any>>(kit.env.DB, 'SELECT * FROM ai_runs');
    expect(row).toMatchObject({ status: 'failed', credits_charged: 0 });
  });
});

describe('runs and threads', () => {
  it('cancels mid-run and charges the actual use', async () => {
    const { runId, operationId } = await json(await start());
    const res = await post(`/runs/${runId}/cancel?${q()}`, {});
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      id: runId,
      status: 'cancelled',
      credits: { charged: 0 },
    });
    expect(terminate).toHaveBeenCalled();
    const op = await first<{ status: string }>(
      kit.env.DB,
      'SELECT status FROM operations WHERE id = ?',
      [operationId],
    );
    expect(op?.status).toBe('cancelled');
  });

  it('shows a thread to its creator only', async () => {
    const { runId } = await json(await start());
    const threadId = (await runRow(runId))?.thread_id;
    const mine = await app.request(
      url(`/threads/${threadId}?${q()}`),
      { headers: auth.admin() },
      kit.env,
    );
    expect(mine.status).toBe(200);
    expect((await json(mine)).messages).toEqual([{ runId, role: 'user', text: 'A loyalty card' }]);
    const other = await member(['org_admin']);
    const theirs = await app.request(
      url(`/threads/${threadId}?${q()}`),
      { headers: other.headers },
      kit.env,
    );
    expect(theirs.status).toBe(404);
    const del = await app.request(
      url(`/threads/${threadId}?${q()}`),
      { method: 'DELETE', headers: other.headers },
      kit.env,
    );
    expect(del.status).toBe(404);
  });

  it('deletes a thread and purges its text', async () => {
    const { runId } = await json(await start());
    await post(`/runs/${runId}/cancel?${q()}`, {});
    const threadId = (await runRow(runId))?.thread_id;
    const del = await app.request(
      url(`/threads/${threadId}?${q()}`),
      { method: 'DELETE', headers: auth.admin() },
      kit.env,
    );
    expect(del.status).toBe(200);
    expect(
      (await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) AS n FROM ai_run_messages'))?.n,
    ).toBe(0);
    const again = await app.request(
      url(`/threads/${threadId}?${q()}`),
      { headers: auth.admin() },
      kit.env,
    );
    expect(again.status).toBe(404);
  });
});

describe('POST /assistant/runs/{id}/apply', () => {
  async function proposal(head: string) {
    await run(
      kit.env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, status, head_version, created_at, updated_at)
       VALUES ('tpl-1', ?, 'tpl-1', 'T', 'uploaded', 'active', ?, 1, 1)`,
      [kit.org.id, head],
    );
    const { runId } = await json(await start({ target: { kind: 'template', id: 'tpl-1' } }));
    await run(kit.env.DB, `UPDATE ai_runs SET status = 'proposal', draft = ? WHERE id = ?`, [
      JSON.stringify({
        base: { templateId: 'tpl-1', version: 'v1' },
        ops: [{ op: 'meta', name: 'N' }],
      }),
      runId,
    ]);
    return runId as string;
  }

  it('is 409 AI_PROPOSAL_STALE when the template moved', async () => {
    const runId = await proposal('v2');
    const res = await post(`/runs/${runId}/apply?${q()}`, {});
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('AI_PROPOSAL_STALE');
  });

  it('saves a new template version for the session that owns the run', async () => {
    const t = await seedEditableTemplate(kit, 'tpl-apply');
    const { runId } = await json(await start({ target: { kind: 'template', id: t.id } }));
    await run(kit.env.DB, `UPDATE ai_runs SET status = 'proposal', draft = ? WHERE id = ?`, [
      t.proposal,
      runId,
    ]);
    const res = await post(`/runs/${runId}/apply?${q()}`, {});
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(body.templateId).toBe(t.id);
    expect(body.version).not.toBe('v1');
    const head = await first<{ head_version: string }>(
      kit.env.DB,
      'SELECT head_version FROM templates WHERE id = ?',
      [t.id],
    );
    expect(head?.head_version).toBe(body.version);
  });

  it('is 403 when the caller no longer has template rights', async () => {
    const runId = await proposal('v1');
    await run(kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE org_id = ?', [
      kit.clock.now(),
      kit.org.id,
    ]);
    const res = await post(`/runs/${runId}/apply?${q()}`, {});
    expect(res.status).toBe(403);
  });

  it('refuses a run without a proposal', async () => {
    const { runId } = await json(await start());
    const res = await post(`/runs/${runId}/apply?${q()}`, {});
    expect(res.status).toBe(409);
    expect((await json(res)).code).toBe('AI_NO_PROPOSAL');
  });
});
