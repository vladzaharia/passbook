import { beforeAll, describe, expect, it } from 'vitest';
import { type JobFixture, jobFixture } from './tag-jobs-test-fixtures.ts';

let f: JobFixture;
beforeAll(async () => {
  f = await jobFixture();
});

async function setup() {
  const d = await f.device();
  const p = await f.pass();
  return { dev: d.scanner.id, pass: p.id, tag: await f.tag() };
}

describe('create: API keys', () => {
  it('nfc:write writes and makes spares, nfc:keys rekeys', async () => {
    const w = await f.key(['nfc:write']);
    const s = await setup();
    const r = await f.create(w.headers, { deviceId: s.dev, kind: 'write', passId: s.pass });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const s2 = await setup();
    expect((await f.create(w.headers, { deviceId: s2.dev, kind: 'spares', count: 2 })).status).toBe(
      201,
    );
    const k = await f.key(['nfc:keys']);
    const s3 = await setup();
    const rk = await f.create(k.headers, { deviceId: s3.dev, kind: 'rekey', tagId: s3.tag });
    expect(rk.status, JSON.stringify(rk.body)).toBe(201);
  });

  it('the scope per kind is kept apart', async () => {
    const w = await f.key(['nfc:write']);
    const k = await f.key(['nfc:keys']);
    const s = await setup();
    expect(
      (await f.create(w.headers, { deviceId: s.dev, kind: 'rekey', tagId: s.tag })).status,
    ).toBe(403);
    expect(
      (await f.create(k.headers, { deviceId: s.dev, kind: 'write', passId: s.pass })).status,
    ).toBe(403);
    expect((await f.create(k.headers, { deviceId: s.dev, kind: 'spares', count: 1 })).status).toBe(
      403,
    );
  });

  it('a key without nfc scopes is refused', async () => {
    const other = await f.key(['passes:read']);
    const s = await setup();
    const r = await f.create(other.headers, { deviceId: s.dev, kind: 'write', passId: s.pass });
    expect([401, 403]).toContain(r.status);
  });

  it('a key never locks for good, spares included (D5)', async () => {
    const w = await f.key(['nfc:write']);
    const s = await setup();
    const a = await f.create(w.headers, {
      deviceId: s.dev,
      kind: 'write',
      passId: s.pass,
      lock: 'permanent',
    });
    expect(a.status).toBe(403);
    const b = await f.create(w.headers, {
      deviceId: s.dev,
      kind: 'spares',
      count: 1,
      lock: 'permanent',
    });
    expect(b.status).toBe(403);
    const c = await f.create(w.headers, {
      deviceId: s.dev,
      kind: 'write',
      passId: s.pass,
      lock: 'password',
    });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
  });

  it('a test-mode key cannot rekey and sees live devices as missing', async () => {
    const k = await f.key(['nfc:keys'], { mode: 'test' });
    const s = await setup();
    const r = await f.create(k.headers, { deviceId: s.dev, kind: 'rekey', tagId: s.tag }, 'test');
    expect([404, 409]).toContain(r.status);
    const w = await f.key(['nfc:write'], { mode: 'test' });
    const t = await f.create(w.headers, { deviceId: s.dev, kind: 'spares', count: 1 }, 'test');
    expect(t.status).toBe(404);
  });

  it('a key of another org is not found', async () => {
    const o = await f.key(['nfc:write'], { orgId: f.other.id });
    const s = await setup();
    const r = await f.create(o.headers, { deviceId: s.dev, kind: 'write', passId: s.pass });
    expect(r.status).toBe(404);
  });
});
