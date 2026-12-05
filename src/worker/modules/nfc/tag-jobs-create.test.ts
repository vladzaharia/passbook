import { beforeAll, describe, expect, it } from 'vitest';
import { type JobFixture, jobFixture } from './tag-jobs-test-fixtures.ts';

let f: JobFixture;
beforeAll(async () => {
  f = await jobFixture();
});

/** A fresh device and what a write, spares or rekey job on it needs. */
async function setup() {
  const d = await f.device();
  const p = await f.pass();
  return { dev: d.scanner.id, pass: p.id, tag: await f.tag() };
}
const code = (r: { body: Record<string, any> | null }) => r.body?.code ?? r.body?.error?.code;

describe('create: sessions', () => {
  it('a pass operator writes and makes spares', async () => {
    const s = await setup();
    const w = await f.create(f.operator.headers, {
      deviceId: s.dev,
      kind: 'write',
      passId: s.pass,
    });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(w.body).toMatchObject({ kind: 'write', state: 'pending', passId: s.pass, mode: 'live' });
    const d2 = await f.device();
    const sp = await f.create(f.operator.headers, {
      deviceId: d2.scanner.id,
      kind: 'spares',
      count: 3,
    });
    expect(sp.status, JSON.stringify(sp.body)).toBe(201);
    expect(sp.body).toMatchObject({ kind: 'spares', targetCount: 3 });
  });

  it('a read-only user and a stranger cannot create', async () => {
    const s = await setup();
    const body = { deviceId: s.dev, kind: 'write', passId: s.pass };
    expect((await f.create(f.reader.headers, body)).status).toBe(403);
    const out = await f.create(f.stranger.headers, body);
    expect(out.status).toBe(404);
    expect(await f.jobOf('x')).toBeNull();
  });

  it('a pass operator cannot rekey', async () => {
    const s = await setup();
    const r = await f.create(f.operator.headers, { deviceId: s.dev, kind: 'rekey', tagId: s.tag });
    expect(r.status).toBe(403);
  });

  it('a manager, an org admin and a platform admin can rekey', async () => {
    for (const who of [f.manager, f.orgAdmin, f.platformAdmin]) {
      const s = await setup();
      const r = await f.create(
        who.headers,
        { deviceId: s.dev, kind: 'rekey', tagId: s.tag },
        'live',
      );
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      expect(r.body.kind).toBe('rekey');
    }
  });

  it('only an org admin or platform admin locks for good', async () => {
    for (const [who, status] of [
      [f.operator, 403],
      [f.manager, 403],
      [f.orgAdmin, 201],
      [f.platformAdmin, 201],
    ] as const) {
      const s = await setup();
      const r = await f.create(who.headers, {
        deviceId: s.dev,
        kind: 'write',
        passId: s.pass,
        lock: 'permanent',
      });
      expect(r.status, JSON.stringify(r.body)).toBe(status);
      if (status === 403) expect(code(r)).toBe('TAG_LOCK_FORBIDDEN');
    }
    const s = await setup();
    const sp = await f.create(f.operator.headers, {
      deviceId: s.dev,
      kind: 'spares',
      count: 2,
      lock: 'permanent',
    });
    expect(sp.status).toBe(403);
  });

  it('the device must be in the same mode and the pass too (D14)', async () => {
    const s = await setup();
    const r = await f.create(
      f.operator.headers,
      { deviceId: s.dev, kind: 'write', passId: s.pass },
      'test',
    );
    expect(r.status).toBe(404);
    const sp = await f.create(
      f.operator.headers,
      { deviceId: s.dev, kind: 'spares', count: 1 },
      'test',
    );
    expect(sp.status).toBe(404);
  });

  it('a rekey is for live tags only', async () => {
    const s = await setup();
    const testTag = await f.tag('test');
    const r = await f.create(
      f.manager.headers,
      { deviceId: s.dev, kind: 'rekey', tagId: testTag },
      'test',
    );
    expect(r.status).toBe(409);
    expect(code(r)).toBe('TAG_REKEY_LIVE_ONLY');
  });

  it('a rekey of another org tag is not found', async () => {
    const s = await setup();
    const foreign = await f.tag('live', f.other.id);
    const r = await f.create(f.manager.headers, { deviceId: s.dev, kind: 'rekey', tagId: foreign });
    expect(r.status).toBe(404);
  });
});
