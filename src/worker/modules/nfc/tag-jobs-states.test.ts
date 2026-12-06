import { beforeAll, describe, expect, it } from 'vitest';
import { type JobFixture, jobFixture } from './tag-jobs-test-fixtures.ts';

let f: JobFixture;
beforeAll(async () => {
  f = await jobFixture();
});

/** A device with a pending write job made by the pass operator. */
async function pending() {
  const d = await f.device();
  const p = await f.pass();
  const r = await f.create(f.operator.headers, {
    deviceId: d.scanner.id,
    kind: 'write',
    passId: p.id,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { d, id: r.body.id as string, scanner: d.scanner };
}
const read = (id: string) => f.nfc(f.operator.headers, 'GET', `/tag-jobs/${id}`);

describe('one live job per device', () => {
  it('two concurrent creates: one wins, the other is busy', async () => {
    const d = await f.device();
    const [p1, p2] = [await f.pass(), await f.pass()];
    const mk = (passId: string) =>
      f.create(f.operator.headers, { deviceId: d.scanner.id, kind: 'write', passId });
    const rs = await Promise.all([mk(p1.id), mk(p2.id)]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 409]);
    const loser = rs.find((r) => r.status === 409);
    expect(loser?.body.code).toBe('TAG_DEVICE_BUSY');
  });

  it('a second create while one is live is busy, and again once it ended', async () => {
    const { scanner, id } = await pending();
    const p = await f.pass();
    const body = { deviceId: scanner.id, kind: 'write', passId: p.id };
    const busy = await f.create(f.operator.headers, body);
    expect(busy.status).toBe(409);
    expect(busy.body.code).toBe('TAG_DEVICE_BUSY');
    await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${id}/cancel`);
    expect((await f.create(f.operator.headers, body)).status).toBe(201);
  });

  it('an offline device is refused before a job exists', async () => {
    const d = await f.device({ online: false });
    const p = await f.pass();
    const r = await f.create(f.operator.headers, {
      deviceId: d.scanner.id,
      kind: 'write',
      passId: p.id,
    });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('TAG_DEVICE_UNREACHABLE');
    expect(await f.count('nfc_tag_jobs', 'scanner_id', d.scanner.id)).toBe(0);
  });
});

describe('states and clocks', () => {
  it('shown turns pending into active', async () => {
    const { scanner, id } = await pending();
    const r = await f.scan(scanner, 'POST', `/tag-jobs/${id}/shown`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.state).toBe('active');
    expect(await f.stateOf(id)).toBe('active');
    expect((await f.scan(scanner, 'POST', `/tag-jobs/${id}/shown`)).status).toBe(200);
  });

  it('a pending job expires at 90 s', async () => {
    const { id } = await pending();
    f.advance(89_000);
    expect((await read(id)).body.state).toBe('pending');
    f.advance(1_000);
    const r = await read(id);
    expect(r.body).toMatchObject({ state: 'expired', endedBy: 'system' });
  });

  it('an active job is idle after 120 s without the device', async () => {
    const { scanner, id } = await pending();
    f.advance(60_000);
    await f.scan(scanner, 'POST', `/tag-jobs/${id}/shown`);
    f.advance(119_000);
    expect((await read(id)).body.state).toBe('active');
    f.advance(1_000);
    expect((await read(id)).body.state).toBe('expired');
  });

  it('the hard cap is 15 minutes', async () => {
    const { scanner, id } = await pending();
    await f.scan(scanner, 'POST', `/tag-jobs/${id}/shown`);
    f.advance(15 * 60_000 + 1_000);
    expect((await read(id)).body.state).toBe('expired');
  });

  it('the device reads current as none once a job lapsed', async () => {
    const { scanner, id } = await pending();
    f.advance(91_000);
    const cur = await f.scan(scanner, 'GET', '/tag-jobs/current');
    expect(cur.body).toEqual({ job: null });
    expect(await f.stateOf(id)).toBe('expired');
  });
});

describe('cancel and take-over', () => {
  it('the Console cancels; again is the same job', async () => {
    const { id } = await pending();
    const r = await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${id}/cancel`);
    expect(r.body).toMatchObject({ state: 'cancelled', endedBy: 'creator' });
    const again = await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${id}/cancel`);
    expect(again.status).toBe(200);
    expect(again.body.state).toBe('cancelled');
  });

  it('an API key cancels its own org job', async () => {
    const { id } = await pending();
    const k = await f.key(['nfc:write']);
    const r = await f.nfc(k.headers, 'POST', `/tag-jobs/${id}/cancel`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.state).toBe('cancelled');
  });

  it('the device cancels', async () => {
    const { scanner, id } = await pending();
    const r = await f.scan(scanner, 'POST', `/tag-jobs/${id}/cancel`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(await f.stateOf(id)).toBe('cancelled');
    expect((await f.jobOf(id))?.ended_by).toBe('device');
    expect((await f.scan(scanner, 'POST', `/tag-jobs/${id}/shown`)).status).toBe(409);
  });

  it('take-over marks the job and stays', async () => {
    const { id } = await pending();
    const r = await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${id}/take-over`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.takeOver).toBe(true);
    expect((await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${id}/take-over`)).status).toBe(200);
    await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${id}/cancel`);
    expect((await f.nfc(f.operator.headers, 'POST', `/tag-jobs/${id}/take-over`)).body.code).toBe(
      'TAG_JOB_ENDED',
    );
  });
});
