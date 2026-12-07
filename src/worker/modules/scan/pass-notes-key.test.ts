import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, withoutTrigger } from '../../../../test/helpers/index.ts';
import { all, run } from '../../platform/db.ts';
import { key, ORIGIN, setupTillKit } from './guard-api-key-test-fixtures.ts';

let t: Awaited<ReturnType<typeof setupTillKit>>;
beforeAll(async () => {
  t = await setupTillKit();
});

const call = (headers: Record<string, string>, passId: string, body?: unknown) =>
  t.app.request(
    `${ORIGIN}/api/v1/scans/passes/${passId}/notes`,
    {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    t.kit.env,
  );
const note = (text = 'Booked by phone') => ({ body: text, idempotencyKey: key() });

describe('notes for API keys', () => {
  it('scans:write adds and scans:read reads; the audit row has no text', async () => {
    const pass = await t.kit.scanPass(t.templateId);
    const writer = await t.mintKey({ scopes: ['scans:write'], terminals: [] });
    const reader = await t.mintKey({ scopes: ['scans:read'], terminals: [] });
    const text = 'Phone booking 5521';
    const added = await call(writer.headers, pass.id, note(text));
    expect(added.status).toBe(200);
    expect(await added.json()).toMatchObject({ body: text, by: 'API key', own: false });
    const listed = await (await call(reader.headers, pass.id)).json();
    expect(listed).toMatchObject({ items: [{ body: text }] });
    const audit = await all<{ actor_type: string; detail: string }>(
      t.kit.env.DB,
      "SELECT actor_type, detail FROM audit_log WHERE target_id = ? AND action = 'scan.note.add'",
      [pass.id],
    );
    expect(audit[0]?.actor_type).toBe('api_key');
    expect(audit[0]?.detail).not.toContain('5521');
    expect(JSON.parse(audit[0]?.detail ?? '{}')).toEqual({ via: 'api', chars: text.length });
  });

  it('a read key cannot add and a write-only key cannot read', async () => {
    const pass = await t.kit.scanPass(t.templateId);
    const writer = await t.mintKey({ scopes: ['scans:write'], terminals: [] });
    const reader = await t.mintKey({ scopes: ['scans:read'], terminals: [] });
    expect((await call(reader.headers, pass.id, note())).status).toBe(403);
    expect((await call(writer.headers, pass.id)).status).toBe(403);
  });

  it('a retried key answers with the first note', async () => {
    const pass = await t.kit.scanPass(t.templateId);
    const writer = await t.mintKey({ scopes: ['scans:write'], terminals: [] });
    const body = note();
    const a = (await (await call(writer.headers, pass.id, body)).json()) as { id: string };
    const b = (await (await call(writer.headers, pass.id, body)).json()) as { id: string };
    expect(b.id).toBe(a.id);
  });

  it('a test key stays in test mode', async () => {
    const live = await t.kit.scanPass(t.templateId);
    const test = await t.kit.scanPass(t.templateId, {}, { mode: 'test' });
    const testKey = await t.mintKey({
      scopes: ['scans:write', 'scans:read'],
      mode: 'test',
      terminals: [],
    });
    expect((await call(testKey.headers, live.id, note())).status).toBe(404);
    expect((await call(testKey.headers, test.id, note())).status).toBe(200);
    const liveKey = await t.mintKey({ scopes: ['scans:read'], terminals: [] });
    expect((await call(liveKey.headers, test.id)).status).toBe(404);
  });

  it('refuses a till key: its terminal scope never writes notes', async () => {
    const pass = await t.kit.scanPass(t.templateId);
    const till = await t.till({ scopes: ['scans:write'] });
    expect((await call(till.headers, pass.id, note())).status).toBe(403);
    expect((await call(till.apiKey.headers, pass.id, note())).status).toBe(403);
  });

  it('follows the api plan level', async () => {
    const pass = await t.kit.scanPass(t.templateId);
    const writer = await t.mintKey({ scopes: ['scans:write'], terminals: [] });
    const reader = await t.mintKey({ scopes: ['scans:read'], terminals: [] });
    await run(
      t.kit.env.DB,
      `INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'api', '"off"', 1)`,
      [t.kit.org.id],
    );
    try {
      const refused = await call(writer.headers, pass.id, note());
      expect(refused.status).toBe(403);
      expect(await refused.json()).toMatchObject({ code: 'FEATURE_NOT_INCLUDED' });
      expect((await call(reader.headers, pass.id)).status).toBe(403);
    } finally {
      await run(t.kit.env.DB, 'DELETE FROM org_entitlement_overrides WHERE org_id = ?', [
        t.kit.org.id,
      ]);
    }
    expect((await call(writer.headers, pass.id, note())).status).toBe(200);
  });

  it('answers 404 for another org pass, on read and write', async () => {
    const pass = await t.kit.scanPass(t.templateId);
    const other = await makeOrg(t.kit.fx);
    await withoutTrigger(t.kit.env.DB, 'pass_credential_transfer_required', () =>
      run(t.kit.env.DB, 'UPDATE passes SET org_id = ? WHERE id = ?', [other.id, pass.id]),
    );
    const writer = await t.mintKey({ scopes: ['scans:write'], terminals: [] });
    const reader = await t.mintKey({ scopes: ['scans:read'], terminals: [] });
    expect((await call(reader.headers, pass.id)).status).toBe(404);
    expect((await call(writer.headers, pass.id, note())).status).toBe(404);
  });

  it('audits a read with ids only', async () => {
    const pass = await t.kit.scanPass(t.templateId);
    const writer = await t.mintKey({ scopes: ['scans:write'], terminals: [] });
    const reader = await t.mintKey({ scopes: ['scans:read'], terminals: [] });
    await call(writer.headers, pass.id, note('Door code 7731'));
    await call(reader.headers, pass.id);
    const rows = await all<{ actor_type: string; actor_id: string; detail: string }>(
      t.kit.env.DB,
      "SELECT actor_type, actor_id, detail FROM audit_log WHERE target_id = ? AND action = 'scan.note.read'",
      [pass.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actor_type: 'api_key', actor_id: reader.id });
    expect(rows[0]?.detail).not.toContain('7731');
  });
});
