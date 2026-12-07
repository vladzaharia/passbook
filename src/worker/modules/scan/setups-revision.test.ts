import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { type FakeAuth, fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { createScannerStore } from './auth-store.ts';
import { getScanner } from './repo-device.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

const ORIGIN = 'https://wallet.test';
let fake: FakeAuth;
let kit: ScanKit;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  kit = await setupScanKit();
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
});
const send = (path: string, method: string, body?: unknown, headers = fake.admin()) =>
  app.request(
    `${ORIGIN}/api/v1${path}`,
    {
      method,
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    kit.env,
  );
const make = async (name: string) => {
  const made = await send('/scan-setups', 'POST', {
    orgId: kit.org.id,
    name,
    kind: 'display',
    deviceRole: 'monitor',
    timeZone: 'UTC',
    watch: { allOrg: true },
  });
  expect(made.status).toBe(201);
  return ((await made.json()) as { id: string }).id;
};
const stored = async (id: string) => {
  const row = await getScanner(kit.env.DB, id);
  if (!row) throw new Error('Missing scanner.');
  return row;
};

describe('scanner setup save revision', () => {
  it('writes and bumps on a matching revision, and refuses the stale one with nothing written', async () => {
    const id = await make('Revision door');
    const before = (await stored(id)).updatedAt;
    kit.clock.advance(5_000);
    const ok = await send(`/scan-setups/${id}`, 'PATCH', {
      name: 'Revision one',
      revision: before,
    });
    expect(ok.status).toBe(200);
    const after = await stored(id);
    expect(after.name).toBe('Revision one');
    expect(after.updatedAt).toBeGreaterThan(before);
    const stale = await send(`/scan-setups/${id}`, 'PATCH', {
      name: 'Revision two',
      revision: before,
    });
    await expectProblem(stale, 409, 'SCANNER_CHANGED');
    expect((await stored(id)).name).toBe('Revision one');
  });

  it('saves unconditionally without a revision', async () => {
    const id = await make('Revision open');
    kit.clock.advance(5_000);
    expect((await send(`/scan-setups/${id}`, 'PATCH', { name: 'Open one' })).status).toBe(200);
    expect((await send(`/scan-setups/${id}`, 'PATCH', { name: 'Open two' })).status).toBe(200);
    expect((await stored(id)).name).toBe('Open two');
  });

  it('does not take a revision across tenants', async () => {
    const id = await make('Revision tenant');
    const other = fake.admin({ mode: 'test' });
    const res = await send(`/scan-setups/${id}`, 'PATCH', { name: 'Nope', revision: 1 }, other);
    expect(res.status).toBe(404);
    expect((await stored(id)).name).toBe('Revision tenant');
  });
});
