import { beforeAll, describe, expect, it } from 'vitest';
import { all } from '../../platform/db.ts';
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
});
