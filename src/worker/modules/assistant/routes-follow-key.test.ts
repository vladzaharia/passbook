import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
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
let terminate: ReturnType<typeof vi.fn>;
let n = 0;

beforeEach(async () => {
  kit = await setupKit();
  for (const table of ['ai_run_messages', 'ai_runs', 'ai_threads'])
    await run(kit.env.DB, `DELETE FROM ${table}`);
  await run(kit.env.DB, `DELETE FROM templates WHERE id IN ('tpl-1', 'tpl-apply')`);
  await run(kit.env.DB, `DELETE FROM settings WHERE key LIKE 'ai.%' OR key = 'assistant.enabled'`);
  clearSettingsCache(kit.env.DB);
  auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  kit.env.ANTHROPIC_API_KEY = 'test-key';
  terminate = vi.fn(async () => undefined);
  kit.env.AI_ASSIST = {
    create: vi.fn(async () => ({})),
    get: vi.fn(async () => ({ terminate })),
  } as never;
});

const BOTH = ['assistant:run', 'templates:write'];
const q = () => `orgId=${kit.org.id}`;
const call = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    `https://wallet.test/api/v1/assistant${path}`,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    kit.env,
  );
const start = async (headers: Record<string, string>, extra: Record<string, unknown> = {}) => {
  const res = await call(
    'POST',
    '/runs',
    { ...headers, 'idempotency-key': `f-${++n}` },
    {
      orgId: kit.org.id,
      target: { kind: 'new' },
      message: 'A loyalty card',
      ...extra,
    },
  );
  expect(res.status).toBe(202);
  return ((await res.json()) as { runId: string }).runId;
};

async function keyOwner(opts: { scopes?: string[] } = {}) {
  const user = await makeUser(kit.fx);
  const membership = await grantKitMembership(kit, kit.org.id, user.id, ['template_author']);
  const session = await makeSession(kit.fx, { userId: user.id });
  const key = await makeApiKey(kit.fx, {
    orgId: kit.org.id,
    kind: 'service',
    createdBy: user.id,
    scopes: opts.scopes ?? BOTH,
    mode: 'test',
  });
  const runId = await start(key.headers);
  return {
    runId,
    key,
    membership,
    session: { ...session.headers, origin: 'https://wallet.test' },
  };
}

const otherKey = async () =>
  makeApiKey(kit.fx, {
    orgId: kit.org.id,
    kind: 'service',
    createdBy: (await makeUser(kit.fx)).id,
    scopes: BOTH,
    mode: 'test',
  });

describe('follow-up routes for the key that started a run', () => {
  it('lets the owner key get, cancel and apply', async () => {
    const { runId, key } = await keyOwner();
    const get = await call('GET', `/runs/${runId}?${q()}`, key.headers);
    expect(get.status).toBe(200);
    const thread = ((await get.json()) as { threadId: string }).threadId;
    expect((await call('GET', `/threads/${thread}?${q()}`, key.headers)).status).toBe(200);
    // No proposal yet: apply gets past the key's proof and stops at the run.
    const apply = await call('POST', `/runs/${runId}/apply?${q()}`, key.headers, {});
    expect(apply.status).toBe(409);
    expect(((await apply.json()) as { code: string }).code).toBe('AI_NO_PROPOSAL');
    const cancel = await call('POST', `/runs/${runId}/cancel?${q()}`, key.headers, {});
    expect(cancel.status).toBe(200);
    expect(terminate).toHaveBeenCalled();
    const del = await call('DELETE', `/threads/${thread}?${q()}`, key.headers);
    expect(del.status).toBe(200);
  });

  it('applies a key proposal until the template moves on', async () => {
    const { runId, key } = await keyOwner();
    await run(
      kit.env.DB,
      `INSERT INTO templates (id, org_id, slug, name, origin, status, head_version, created_at, updated_at)
       VALUES ('tpl-1', ?, 'tpl-1', 'T', 'uploaded', 'active', 'v2', 1, 1)`,
      [kit.org.id],
    );
    await run(kit.env.DB, `UPDATE ai_runs SET status = 'proposal', draft = ? WHERE id = ?`, [
      JSON.stringify({ base: { templateId: 'tpl-1', version: 'v1' }, ops: [] }),
      runId,
    ]);
    const res = await call('POST', `/runs/${runId}/apply?${q()}`, key.headers, {});
    expect(((await res.json()) as { code: string }).code).toBe('AI_PROPOSAL_STALE');
  });

  it('applies a valid key proposal and saves a new template version', async () => {
    const { runId, key } = await keyOwner();
    const t = await seedEditableTemplate(kit, 'tpl-apply');
    const count = () =>
      first<{ n: number }>(
        kit.env.DB,
        'SELECT COUNT(*) AS n FROM template_versions WHERE template_id = ?',
        [t.id],
      ).then((r) => r?.n ?? 0);
    const before = await count();
    await run(kit.env.DB, `UPDATE ai_runs SET status = 'proposal', draft = ? WHERE id = ?`, [
      t.proposal,
      runId,
    ]);
    const res = await call('POST', `/runs/${runId}/apply?${q()}`, key.headers, {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as { templateId: string; version: string };
    expect(body.templateId).toBe(t.id);
    expect(body.version).not.toBe('v1');
    expect(await count()).toBe(before + 1);
  });

  it('is 404 to another key of the same org', async () => {
    const { runId } = await keyOwner();
    const other = await otherKey();
    for (const [m, p] of [
      ['GET', `/runs/${runId}?${q()}`],
      ['POST', `/runs/${runId}/cancel?${q()}`],
      ['POST', `/runs/${runId}/apply?${q()}`],
    ] as const)
      expect((await call(m, p, other.headers, m === 'POST' ? {} : undefined)).status).toBe(404);
  });

  it("is 404 to the creator's own session, thread included", async () => {
    const { runId, session, key } = await keyOwner();
    const get = await call('GET', `/runs/${runId}?${q()}`, key.headers);
    const thread = ((await get.json()) as { threadId: string }).threadId;
    expect((await call('GET', `/runs/${runId}?${q()}`, session)).status).toBe(404);
    expect((await call('POST', `/runs/${runId}/cancel?${q()}`, session, {})).status).toBe(404);
    expect((await call('GET', `/threads/${thread}?${q()}`, session)).status).toBe(404);
    expect((await call('DELETE', `/threads/${thread}?${q()}`, session)).status).toBe(404);
  });

  it("is 404 to a key for a session's run and thread", async () => {
    const key = (await keyOwner()).key;
    await run(kit.env.DB, `UPDATE ai_runs SET status = 'cancelled'`);
    const runId = await start(auth.admin());
    expect((await call('GET', `/runs/${runId}?${q()}`, key.headers)).status).toBe(404);
    expect((await call('POST', `/runs/${runId}/apply?${q()}`, key.headers, {})).status).toBe(404);
    const thread = (
      (await (await call('GET', `/runs/${runId}?${q()}`, auth.admin())).json()) as {
        threadId: string;
      }
    ).threadId;
    expect((await call('GET', `/threads/${thread}?${q()}`, key.headers)).status).toBe(404);
  });

  it.each([['assistant:run'], ['templates:write']])(
    'refuses a key holding only %s',
    async (scope) => {
      const { runId, key } = await keyOwner();
      const creator = await first<{ created_by: string }>(
        kit.env.DB,
        'SELECT created_by FROM api_keys WHERE id = ?',
        [key.id],
      );
      const short = await makeApiKey(kit.fx, {
        orgId: kit.org.id,
        kind: 'service',
        createdBy: creator?.created_by ?? '',
        scopes: [scope],
        mode: 'test',
      });
      // The run names the short key as its starter, with the real creator.
      const row = await first<{ principal: string }>(
        kit.env.DB,
        'SELECT principal FROM ai_runs WHERE id = ?',
        [runId],
      );
      await run(kit.env.DB, 'UPDATE ai_runs SET principal = ? WHERE id = ?', [
        (row?.principal ?? '').replace(key.id, short.id),
        runId,
      ]);
      const res = await call('GET', `/runs/${runId}?${q()}`, short.headers);
      expect(res.status).toBe(403);
    },
  );

  it('refuses a revoked key', async () => {
    const { runId, key } = await keyOwner();
    await run(kit.env.DB, 'UPDATE api_keys SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      key.id,
    ]);
    const res = await call('GET', `/runs/${runId}?${q()}`, key.headers);
    expect(res.status).toBe(401);
  });

  it('refuses a Live key', async () => {
    const live = await makeApiKey(kit.fx, {
      orgId: kit.org.id,
      kind: 'service',
      createdBy: (await makeUser(kit.fx)).id,
      scopes: BOTH,
      mode: 'live',
    });
    const { runId } = await keyOwner();
    const res = await call('GET', `/runs/${runId}?${q()}`, live.headers);
    expect(res.status).toBeGreaterThanOrEqual(403);
    expect(res.status).not.toBe(200);
  });

  it('refuses once the creator lost the author role', async () => {
    const { runId, key, membership } = await keyOwner();
    await run(kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      membership,
    ]);
    for (const [m, p] of [
      ['GET', `/runs/${runId}?${q()}`],
      ['POST', `/runs/${runId}/cancel?${q()}`],
      ['POST', `/runs/${runId}/apply?${q()}`],
    ] as const)
      expect((await call(m, p, key.headers, m === 'POST' ? {} : undefined)).status).toBe(403);
  });
});
