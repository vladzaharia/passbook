import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { type FakeAuth, fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { createScannerStore } from './auth-store.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { RACE_GRANT_INSERT } from './race-tags.ts';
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
const send = async (path: string, method: string, body?: unknown, headers = fake.admin()) =>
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
const revisionOf = async (id: string) =>
  (
    await kit.env.DB.prepare('SELECT setup_revision AS n FROM scanners WHERE id = ?')
      .bind(id)
      .first<{ n: number }>()
  )?.n ?? -1;
const read = async (id: string) =>
  (await (await send(`/scan-setups/${id}`, 'GET')).json()) as { revision: number };
const changed = 'This scanner changed. Reload its settings and try again.';

describe('scanner setup save revision', () => {
  it('returns the revision on read and save, and chains saves on it', async () => {
    const id = await make('Revision chain');
    const first = (await read(id)).revision;
    const res = await send(`/scan-setups/${id}`, 'PATCH', { name: 'Chain one', revision: first });
    expect(res.status).toBe(200);
    const second = ((await res.json()) as { revision: number }).revision;
    expect(second).toBeGreaterThan(first);
    expect((await read(id)).revision).toBe(second);
    const next = await send(`/scan-setups/${id}`, 'PATCH', { name: 'Chain two', revision: second });
    expect(next.status).toBe(200);
    expect(((await next.json()) as { revision: number }).revision).toBeGreaterThan(second);
  });

  it('refuses the stale revision with nothing written, and only ever increases', async () => {
    const id = await make('Revision door');
    const seen = [await revisionOf(id)];
    for (const name of ['Revision one', 'Revision two']) {
      const ok = await send(`/scan-setups/${id}`, 'PATCH', { name, revision: seen.at(-1) });
      expect(ok.status).toBe(200);
      seen.push(await revisionOf(id));
    }
    expect(seen.every((n, i) => i === 0 || n > (seen[i - 1] ?? 0))).toBe(true);
    const stale = await send(`/scan-setups/${id}`, 'PATCH', {
      name: 'Revision three',
      revision: seen[0],
    });
    await expectProblem(stale, 409, 'SCANNER_CHANGED');
    expect((await stored(id)).name).toBe('Revision two');
    expect(await revisionOf(id)).toBe(seen.at(-1));
  });

  it('saves unconditionally without a revision', async () => {
    const id = await make('Revision open');
    expect((await send(`/scan-setups/${id}`, 'PATCH', { name: 'Open one' })).status).toBe(200);
    expect((await send(`/scan-setups/${id}`, 'PATCH', { name: 'Open two' })).status).toBe(200);
    expect((await stored(id)).name).toBe('Open two');
  });

  it('does not take a revision across tenants', async () => {
    const id = await make('Revision tenant');
    const other = fake.admin({ mode: 'test' });
    const res = await send(
      `/scan-setups/${id}`,
      'PATCH',
      { name: 'Nope', revision: await revisionOf(id) },
      other,
    );
    expect(res.status).toBe(404);
    expect((await stored(id)).name).toBe('Revision tenant');
    expect(await revisionOf(id)).toBe(0);
  });

  it('refuses a save that races another one past the pre-check, with the same message', async () => {
    const id = await make('Revision race');
    const revision = await revisionOf(id);
    const { result, fired } = await beforeBatch(
      kit.env,
      RACE_GRANT_INSERT,
      (db) =>
        db
          .prepare(
            "UPDATE scanners SET name = 'Raced', setup_revision = setup_revision + 1 WHERE id = ?",
          )
          .bind(id)
          .run(),
      () => send(`/scan-setups/${id}`, 'PATCH', { name: 'Loser', revision }),
    );
    expect(fired).toBe(true);
    await expectProblem(result, 409, 'SCANNER_CHANGED');
    expect(((await result.clone().json()) as { detail?: string }).detail).toBe(changed);
    expect((await stored(id)).name).toBe('Raced');
    const audit = await kit.env.DB.prepare(
      "SELECT count(*) AS n FROM audit_log WHERE target_id = ? AND action = 'scanner.setup_update'",
    )
      .bind(id)
      .first<{ n: number }>();
    expect(audit?.n).toBe(0);
  });

  it('gives the pre-check the same message', async () => {
    const id = await make('Revision message');
    const res = await send(`/scan-setups/${id}`, 'PATCH', { name: 'Late', revision: 99 });
    await expectProblem(res, 409, 'SCANNER_CHANGED');
    expect(((await res.clone().json()) as { detail?: string }).detail).toBe(changed);
  });

  it('does not move on device activity', async () => {
    const id = await make('Revision device');
    const before = await revisionOf(id);
    const updatedBefore = (await stored(id)).updatedAt;
    kit.clock.advance(5_000);
    await kit.env.DB.prepare(
      'UPDATE scanners SET updated_at = updated_at + 1, staff_seen_at = ?, paused_at = ? WHERE id = ?',
    )
      .bind(kit.clock.now(), kit.clock.now(), id)
      .run();
    expect((await stored(id)).updatedAt).toBeGreaterThan(updatedBefore);
    expect(await revisionOf(id)).toBe(before);
    const ok = await send(`/scan-setups/${id}`, 'PATCH', {
      name: 'After device',
      revision: before,
    });
    expect(ok.status).toBe(200);
  });
});
