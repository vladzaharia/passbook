import { beforeEach, describe, expect, it, vi } from 'vitest';
import { makeApiKey, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { assistantRunContext } from '../../workflows/assistant-run-context.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { holdsCapability, runAuthorityOf } from './tools/authority.ts';

let kit: Kit;
let app: ReturnType<typeof createApp>;
let create: ReturnType<typeof vi.fn>;
let n = 0;

beforeEach(async () => {
  kit = await setupKit();
  for (const table of ['ai_run_messages', 'ai_runs', 'ai_threads'])
    await run(kit.env.DB, `DELETE FROM ${table}`);
  await run(kit.env.DB, `DELETE FROM settings WHERE key LIKE 'ai.%' OR key = 'assistant.enabled'`);
  clearSettingsCache(kit.env.DB);
  const auth = await setupTenantTestAuth(kit);
  app = createApp({ stores: auth.stores, clock: kit.clock });
  kit.env.ANTHROPIC_API_KEY = 'test-key';
  create = vi.fn(async () => ({}));
  kit.env.AI_ASSIST = { create, get: vi.fn() } as never;
});

const BOTH = ['assistant:run', 'templates:write'];

async function keyStart(opts: { scopes?: string[]; mode?: 'live' | 'test' } = {}) {
  const user = await makeUser(kit.fx);
  const membership = await grantKitMembership(kit, kit.org.id, user.id, ['template_author']);
  const key = await makeApiKey(kit.fx, {
    orgId: kit.org.id,
    kind: 'service',
    createdBy: user.id,
    scopes: opts.scopes ?? BOTH,
    mode: opts.mode ?? 'test',
  });
  const res = await app.request(
    'https://wallet.test/api/v1/assistant/runs',
    {
      method: 'POST',
      headers: {
        ...key.headers,
        'content-type': 'application/json',
        'idempotency-key': `key-${++n}`,
      },
      body: JSON.stringify({
        orgId: kit.org.id,
        target: { kind: 'new' },
        message: 'A loyalty card',
      }),
    },
    kit.env,
  );
  return { res, user, key, membership };
}

const body = async (res: Response) => (await res.json()) as Record<string, any>;

describe('POST /assistant/runs with a key', () => {
  it('starts a Test key with both scopes as its creator, with the key stored', async () => {
    const { res, user, key } = await keyStart();
    expect(res.status).toBe(202);
    const { runId } = await body(res);
    expect(create).toHaveBeenCalledTimes(1);
    const row = await first<{ user_id: string; principal: string }>(
      kit.env.DB,
      'SELECT t.created_by AS user_id, r.principal FROM ai_runs r JOIN ai_threads t ON t.id = r.thread_id WHERE r.id = ?',
      [runId],
    );
    expect(row?.user_id).toBe(user.id);
    const authority = runAuthorityOf(JSON.parse(row?.principal ?? '{}'));
    expect(authority).toMatchObject({ userId: user.id, key: { keyId: key.id } });
    const ctx = assistantRunContext(kit.env, { runId }, undefined, kit.clock);
    expect(await holdsCapability(ctx, kit.org.id, authority, 'templates:author')).toBe(true);
    expect(await holdsCapability(ctx, kit.org.id, authority, 'templates:publish')).toBe(false);
  });

  it('refuses a Live key and holds no run', async () => {
    const { res } = await keyStart({ mode: 'live' });
    expect(res.status).toBe(403);
    expect((await body(res)).code).toBe('KEY_TEST_ONLY');
    expect(create).not.toHaveBeenCalled();
  });

  it.each([['assistant:run'], ['templates:write']])('refuses a key holding only %s', async (s) => {
    const { res } = await keyStart({ scopes: [s] });
    expect(res.status).toBe(403);
    expect(create).not.toHaveBeenCalled();
    expect(await first(kit.env.DB, 'SELECT id FROM ai_runs')).toBeNull();
  });

  it('refuses at commit once the creator has lost their membership', async () => {
    const { res, membership } = await keyStart();
    const { runId } = await body(res);
    const row = await first<{ principal: string }>(
      kit.env.DB,
      'SELECT principal FROM ai_runs WHERE id = ?',
      [runId],
    );
    const authority = runAuthorityOf(JSON.parse(row?.principal ?? '{}'));
    await run(kit.env.DB, 'UPDATE org_memberships SET revoked_at = ? WHERE id = ?', [
      kit.clock.now(),
      membership,
    ]);
    const ctx = assistantRunContext(kit.env, { runId }, undefined, kit.clock);
    expect(await holdsCapability(ctx, kit.org.id, authority, 'templates:author')).toBe(false);
  });
});
