import { beforeAll, describe, expect, it } from 'vitest';
import { type JobFixture, jobFixture, SOURCE } from './tag-jobs-test-fixtures.ts';

let f: JobFixture;
beforeAll(async () => {
  f = await jobFixture();
});

type Item = { id: string; unavailable: string | null; online: boolean };
async function list(query = '', mode = 'live', who = f.operator) {
  const r = await f.nfc(
    who.headers,
    'GET',
    `/tag-devices?orgId=${f.kit.org.id}${query}`,
    undefined,
    mode,
  );
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.items as Item[];
}
const why = async (id: string, query = '') =>
  (await list(query, 'live', query.includes('rekey') ? f.manager : f.operator)).find(
    (d) => d.id === id,
  )?.unavailable;

describe('GET /nfc/tag-devices: the first reason in §2.3 order', () => {
  it('an eligible device has none, and sorts first', async () => {
    const ok = await f.device();
    const off = await f.device({ online: false });
    const items = await list();
    expect(items.find((d) => d.id === ok.scanner.id)).toMatchObject({
      unavailable: null,
      online: true,
    });
    expect(items.find((d) => d.id === off.scanner.id)?.unavailable).toBe('offline');
    expect(items.findIndex((d) => d.id === ok.scanner.id)).toBeLessThan(
      items.findIndex((d) => d.id === off.scanner.id),
    );
  });

  it('type: a customer screen cannot take jobs, even offline and unreported', async () => {
    const d = await f.device({ online: false, report: false });
    await f.run("UPDATE scanners SET device_role = 'customer', kind = 'device' WHERE id = ?", [
      d.scanner.id,
    ]);
    expect(await why(d.scanner.id)).toBe('type');
  });

  it('offline comes before stale', async () => {
    const d = await f.device({ online: false, report: false });
    expect(await why(d.scanner.id)).toBe('offline');
  });

  it('stale (no report) comes before no_write', async () => {
    const d = await f.device({ report: false });
    expect(await why(d.scanner.id, '&kind=rekey')).toBe('stale');
  });

  it('a report older than 10 minutes is stale', async () => {
    const d = await f.device();
    f.advance(10 * 60_000 + 1_000);
    expect(await why(d.scanner.id)).toBe('stale');
    await f.scan(d.scanner, 'PUT', '/tag-devices/me', { tagWrite: { sources: [SOURCE] } });
    expect(await why(d.scanner.id)).toBeNull();
  });

  it('no_write comes before requests_off', async () => {
    const d = await f.device({
      sources: [{ ...SOURCE, program: false }],
      tags: { assign: 'never' },
    });
    expect(await why(d.scanner.id, '&kind=rekey')).toBe('no_write');
    expect(await why(d.scanner.id, '&kind=write')).toBe('requests_off');
  });

  it('a lock needs a lockable source', async () => {
    const d = await f.device({ sources: [{ ...SOURCE, lockable: false }] });
    expect(await why(d.scanner.id, '&kind=write&lock=password')).toBe('no_write');
    expect(await why(d.scanner.id, '&kind=write')).toBeNull();
  });

  it('requests_off comes before busy, busy last', async () => {
    const a = await f.device({ tags: { assign: 'never' } });
    const b = await f.device();
    const pa = await f.pass();
    await f.run(
      `INSERT INTO nfc_tag_jobs (id, org_id, mode, kind, state, scanner_id, created_by_type, created_by_id, created_by_name,
         creator_epoch, pass_id, binding, lock, target_count, created_at)
       VALUES ('j-a', ?, 'live', 'write', 'pending', ?, 'user', 'u', '', '{}', ?, 'pass', 'none', 1, ?)`,
      [f.kit.org.id, a.scanner.id, pa.id, f.kit.clock.now()],
    );
    expect(await why(a.scanner.id)).toBe('requests_off');
    const p = await f.pass();
    await f.create(f.operator.headers, { deviceId: b.scanner.id, kind: 'write', passId: p.id });
    expect(await why(b.scanner.id)).toBe('busy');
  });

  it('lists one mode only (D14) and only the caller org', async () => {
    const live = await f.device();
    expect((await list('', 'test')).some((d) => d.id === live.scanner.id)).toBe(false);
    const foreign = await f.otherScanner();
    expect((await list()).some((d) => d.id === foreign.id)).toBe(false);
  });

  it('a read-only user and a stranger are refused', async () => {
    const q = `/tag-devices?orgId=${f.kit.org.id}`;
    expect((await f.nfc(f.reader.headers, 'GET', q)).status).toBe(403);
    expect((await f.nfc(f.stranger.headers, 'GET', q)).status).toBe(404);
  });
});

describe('device routes', () => {
  it('another scanner job is a 404 on shown and cancel', async () => {
    const a = await f.device();
    const b = await f.device();
    const p = await f.pass();
    const r = await f.create(f.operator.headers, {
      deviceId: a.scanner.id,
      kind: 'write',
      passId: p.id,
    });
    const id = r.body.id as string;
    expect((await f.scan(b.scanner, 'POST', `/tag-jobs/${id}/shown`)).status).toBe(404);
    expect((await f.scan(b.scanner, 'POST', `/tag-jobs/${id}/cancel`)).status).toBe(404);
    expect(await f.stateOf(id)).toBe('pending');
  });

  it('current returns only this scanner live job', async () => {
    const a = await f.device();
    const b = await f.device();
    const p = await f.pass();
    const r = await f.create(f.operator.headers, {
      deviceId: a.scanner.id,
      kind: 'write',
      passId: p.id,
    });
    const mine = await f.scan(a.scanner, 'GET', '/tag-jobs/current');
    expect(mine.body.job).toMatchObject({ id: r.body.id, kind: 'write', state: 'pending' });
    expect((await f.scan(b.scanner, 'GET', '/tag-jobs/current')).body).toEqual({ job: null });
    await f.scan(a.scanner, 'POST', `/tag-jobs/${r.body.id}/cancel`);
    expect((await f.scan(a.scanner, 'GET', '/tag-jobs/current')).body).toEqual({ job: null });
  });

  it('a Console job of another org reads as not found', async () => {
    const a = await f.device();
    const p = await f.pass();
    const r = await f.create(f.operator.headers, {
      deviceId: a.scanner.id,
      kind: 'write',
      passId: p.id,
    });
    expect((await f.nfc(f.stranger.headers, 'GET', `/tag-jobs/${r.body.id}`)).status).toBe(404);
    expect((await f.nfc(f.stranger.headers, 'POST', `/tag-jobs/${r.body.id}/cancel`)).status).toBe(
      404,
    );
    expect(
      (await f.nfc(f.operator.headers, 'GET', `/tag-jobs/${r.body.id}`, undefined, 'test')).status,
    ).toBe(404);
  });
});
