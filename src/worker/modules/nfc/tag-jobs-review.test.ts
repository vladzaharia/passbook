import { beforeAll, describe, expect, it } from 'vitest';
import { scanDeviceLive } from './repo-tag-jobs.ts';
import { type JobFixture, jobFixture } from './tag-jobs-test-fixtures.ts';

let f: JobFixture;
beforeAll(async () => {
  f = await jobFixture();
});

async function made(headers = f.operator.headers) {
  const d = await f.device();
  const p = await f.pass();
  const r = await f.create(headers, { deviceId: d.scanner.id, kind: 'write', passId: p.id });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { d, scanner: d.scanner, id: r.body.id as string };
}

describe('a lapsed job never blocks a device (M1)', () => {
  it('create ends it in its own grant and goes through', async () => {
    const { scanner, id } = await made();
    f.advance(91_000);
    const p = await f.pass();
    const r = await f.create(f.operator.headers, {
      deviceId: scanner.id,
      kind: 'write',
      passId: p.id,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(await f.jobOf(id)).toMatchObject({ state: 'expired', ended_by: 'system' });
    expect(await f.stateOf(r.body.id as string)).toBe('pending');
  });

  it('the device list does not count it as busy', async () => {
    const { scanner } = await made();
    const busy = async () => {
      const l = await f.nfc(f.operator.headers, 'GET', `/tag-devices?orgId=${f.kit.org.id}`);
      const items = l.body.items as { id: string; unavailable: string | null }[];
      return items.find((i) => i.id === scanner.id)?.unavailable;
    };
    expect(await busy()).toBe('busy');
    f.advance(91_000);
    expect(await busy()).toBeNull();
  });

  it('two creates racing for a lapsed job: one wins, the other is busy', async () => {
    const { scanner, id } = await made();
    f.advance(91_000);
    const [p1, p2] = [await f.pass(), await f.pass()];
    const mk = (passId: string) =>
      f.create(f.operator.headers, { deviceId: scanner.id, kind: 'write', passId });
    const rs = await Promise.all([mk(p1.id), mk(p2.id)]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await f.stateOf(id)).toBe('expired');
  });
});

describe('a switched device cannot act on a job (M2)', () => {
  it('is refused on current, shown and cancel once it is no scan device', async () => {
    const { scanner, id } = await made();
    const live = () => scanDeviceLive(f.kit.env.DB, f.kit.org.id, 'live', scanner.id);
    expect(await live()).toBe(true);
    await f.run("UPDATE scanners SET device_role = 'customer' WHERE id = ?", [scanner.id]);
    expect(await live()).toBe(false);
    expect((await f.scan(scanner, 'GET', '/tag-jobs/current')).body.job ?? null).toBeNull();
    expect((await f.scan(scanner, 'POST', `/tag-jobs/${id}/shown`)).status).toBe(403);
    expect((await f.scan(scanner, 'POST', `/tag-jobs/${id}/cancel`)).status).toBe(403);
    expect(await f.stateOf(id)).toBe('pending');
  });
});

describe('a key limited to templates (L1)', () => {
  const limited = () => f.key(['nfc:write'], { templateIds: [f.tpl] });
  const make = async (template?: string) => {
    const d = await f.device();
    const p = await f.pass(template ? { template } : undefined);
    const r = await f.create(f.operator.headers, {
      deviceId: d.scanner.id,
      kind: 'write',
      passId: p.id,
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };

  it('sees only jobs on passes inside its templates; cancel and take-over reach none outside', async () => {
    const k = await limited();
    const inside = await make();
    expect((await f.nfc(k.headers, 'GET', `/tag-jobs/${inside}`)).status).toBe(200);
    const outside = await make(f.otherTpl);
    for (const [method, path] of [
      ['GET', ''],
      ['POST', '/cancel'],
      ['POST', '/take-over'],
    ] as const)
      expect((await f.nfc(k.headers, method, `/tag-jobs/${outside}${path}`)).status).toBe(404);
    expect(await f.stateOf(outside)).toBe('pending');
  });

  it('reads a lapsed job as ended, and is refused create, cancel and take-over with TAG_KEY_LIMITED', async () => {
    const k = await limited();
    const id = await make();
    const code = async (method: string, path: string, body?: unknown) => {
      const r = await f.nfc(k.headers, method, path, body);
      return { status: r.status, code: r.body.code };
    };
    const refused = { status: 403, code: 'TAG_KEY_LIMITED' };
    expect(await code('POST', `/tag-jobs/${id}/cancel`)).toEqual(refused);
    expect(await code('POST', `/tag-jobs/${id}/take-over`)).toEqual(refused);
    const d = await f.device();
    const p = await f.pass();
    expect(
      await code('POST', '/tag-jobs', { deviceId: d.scanner.id, kind: 'write', passId: p.id }),
    ).toEqual(refused);
    f.advance(91_000);
    const r = await f.nfc(k.headers, 'GET', `/tag-jobs/${id}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.state).toBe('expired');
  });

  it('is refused spares jobs, and cannot see one', async () => {
    const k = await limited();
    const d = await f.device();
    expect(
      (await f.create(k.headers, { deviceId: d.scanner.id, kind: 'spares', count: 1 })).status,
    ).toBe(403);
    const s = await f.create(f.operator.headers, {
      deviceId: d.scanner.id,
      kind: 'spares',
      count: 1,
    });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect((await f.nfc(k.headers, 'GET', `/tag-jobs/${s.body.id}`)).status).toBe(404);
  });
});

describe('the creator loses a key (L2)', () => {
  it('a key past its expiry ends its job as revoked', async () => {
    const k = await f.key(['nfc:write'], { expiresAt: f.kit.clock.now() + 30_000 });
    const a = await made(k.headers);
    f.advance(31_000);
    const r = await f.nfc(f.operator.headers, 'GET', `/tag-jobs/${a.id}`);
    expect(r.body).toMatchObject({ state: 'failed', errorCode: 'TAG_JOB_REVOKED' });
  });
});

describe('who sees what', () => {
  it('the device sees the creator by first name only', async () => {
    const { scanner } = await made();
    const cur = await f.scan(scanner, 'GET', '/tag-jobs/current');
    const name = (cur.body.job as { requestedByName: string | null }).requestedByName ?? '';
    expect(name).not.toMatch(/\s/);
  });

  it('another member cancelling is not recorded as the creator', async () => {
    const { id } = await made();
    const r = await f.nfc(f.manager.headers, 'POST', `/tag-jobs/${id}/cancel`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.endedBy).toBe('system');
    const own = await made();
    const mine = await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${own.id}/cancel`);
    expect(mine.body.endedBy).toBe('creator');
  });
});
