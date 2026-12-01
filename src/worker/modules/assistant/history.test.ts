import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { grantKitMembership } from '../passes/apple-release-test-fixtures.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { seedEditableTemplate } from './apply-test-fixtures.ts';
import { fakeModel } from './loop/loop-test-fixtures.ts';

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

const q = () => `orgId=${kit.org.id}`;
const call = (path: string, init: RequestInit = {}, headers = auth.admin()) =>
  app.request(
    `https://wallet.test/api/v1/assistant${path}`,
    { ...init, headers: { ...headers, 'content-type': 'application/json', ...init.headers } },
    kit.env,
  );
const json = async (res: Response) => (await res.json()) as Record<string, any>;

async function applyOps(
  templateId: string,
  ops: unknown[],
): Promise<{ runId: string; version: string }> {
  const res = await call('/runs', {
    method: 'POST',
    headers: { 'idempotency-key': `h-${++n}` },
    body: JSON.stringify({
      orgId: kit.org.id,
      target: { kind: 'template', id: templateId },
      message: 'Change the name',
    }),
  });
  const { runId } = await json(res);
  const base = await first<{ head_version: string }>(
    kit.env.DB,
    'SELECT head_version FROM templates WHERE id = ?',
    [templateId],
  );
  await run(kit.env.DB, `UPDATE ai_runs SET status = 'proposal', draft = ? WHERE id = ?`, [
    JSON.stringify({ base: { templateId, version: base?.head_version }, ops }),
    runId,
  ]);
  const applied = await call(`/runs/${runId}/apply?${q()}`, { method: 'POST', body: '{}' });
  expect(applied.status).toBe(200);
  return { runId: runId as string, version: (await json(applied)).version as string };
}

const head = (id: string) =>
  first<{ head_version: string }>(kit.env.DB, 'SELECT head_version FROM templates WHERE id = ?', [
    id,
  ]).then((r) => r?.head_version);
const history = (id: string, headers = auth.admin()) =>
  call(`/templates/${id}/history?${q()}`, {}, headers);

describe('GET /assistant/templates/{id}/history', () => {
  it('lists applied runs with credits and marks a head moved back as restored', async () => {
    const t = await seedEditableTemplate(kit, 'tpl-hist');
    const first1 = await applyOps(t.id, [{ op: 'meta', name: 'Renamed once' }]);
    expect(await head(t.id)).toBe(first1.version);
    let body = await json(await history(t.id));
    expect(body.headVersion).toBe(first1.version);
    expect(body.versions).toHaveLength(1);
    expect(body.versions[0]).toMatchObject({
      version: first1.version,
      runId: first1.runId,
      prompt: 'Change the name',
      restored: false,
    });
    const second = await applyOps(t.id, [{ op: 'meta', name: 'Renamed twice' }]);
    expect(second.version).not.toBe(first1.version);
    // Saving content equal to an older version is deduplicated (`created:false`) and still moves the head.
    const back = await applyOps(t.id, [{ op: 'meta', name: 'Renamed once' }]);
    expect(back.version).toBe(first1.version);
    expect(await head(t.id)).toBe(first1.version);
    const count = await first<{ n: number }>(
      kit.env.DB,
      'SELECT COUNT(*) AS n FROM template_versions WHERE template_id = ?',
      [t.id],
    );
    expect(count?.n).toBe(3);
    body = await json(await history(t.id));
    expect(body.headVersion).toBe(first1.version);
    const by = (v: string) => body.versions.find((x: { version: string }) => x.version === v);
    expect(by(first1.version).restored).toBe(true);
    expect(by(second.version).restored).toBe(false);
  });

  it('hides the prompt from another member and 404s a foreign template', async () => {
    const t = await seedEditableTemplate(kit, 'tpl-hist2');
    await applyOps(t.id, [{ op: 'meta', name: 'Renamed' }]);
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id });
    await grantKitMembership(kit, kit.org.id, user.id, ['org_admin']);
    const other = { ...session.headers, origin: 'https://wallet.test' };
    const body = await json(await history(t.id, other));
    expect(body.versions[0].prompt).toBeNull();
    expect((await history('nope')).status).toBe(404);
  });

  async function memberOf(roles: ('org_admin' | 'pass_operator' | 'read_only')[]) {
    const user = await makeUser(kit.fx);
    const session = await makeSession(kit.fx, { userId: user.id });
    await grantKitMembership(kit, kit.org.id, user.id, roles);
    return { ...session.headers, origin: 'https://wallet.test' };
  }

  it('hides another member run id and credits from a caller who does not manage the org', async () => {
    const t = await seedEditableTemplate(kit, 'tpl-hist3');
    const ran = await applyOps(t.id, [{ op: 'meta', name: 'Renamed' }]);
    const reader = await json(await history(t.id, await memberOf(['pass_operator'])));
    expect(reader.versions[0]).toMatchObject({ runId: null, credits: null, prompt: null });
    const manager = await json(await history(t.id, await memberOf(['org_admin'])));
    expect(manager.versions[0]).toMatchObject({ runId: ran.runId, prompt: null });
    expect(manager.versions[0].credits).not.toBeNull();
    const own = await json(await history(t.id));
    expect(own.versions[0]).toMatchObject({ runId: ran.runId, prompt: 'Change the name' });
  });

  it('keeps a key run prompt from its creator session', async () => {
    const t = await seedEditableTemplate(kit, 'tpl-hist4');
    const ran = await applyOps(t.id, [{ op: 'meta', name: 'Renamed' }]);
    await run(kit.env.DB, 'UPDATE ai_runs SET principal = ? WHERE id = ?', [
      JSON.stringify({ kind: 'api_key', keyId: 'key-1' }),
      ran.runId,
    ]);
    const body = await json(await history(t.id));
    expect(body.versions[0].prompt).toBeNull();
  });
});
