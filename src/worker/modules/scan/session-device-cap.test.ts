import { beforeAll, describe, expect, it } from 'vitest';
import { SESSION_DEVICE_CAP } from '../../../shared/contracts/scan-access.ts';
import { all, run } from '../../platform/db.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

/** Puts one more live device in the session, straight into the tables. */
async function seedDevice(db: D1Database, sessionId: string) {
  const s = await fixture.kit.scanner();
  await run(
    db,
    "INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode) VALUES (?, ?, ?, 'live')",
    [s.id, sessionId, fixture.kit.org.id],
  );
}
const count = async (sessionId: string) =>
  (
    await all(fixture.kit.env.DB, 'SELECT 1 FROM scanning_devices WHERE session_id = ?', [
      sessionId,
    ])
  ).length;
const add = (sessionId: string, name: string) =>
  fixture.call('POST', `/scanning-sessions/${sessionId}/devices`, { name, surface: 'phone' });

describe('the device cap of a session', () => {
  it('allows an add below the cap and refuses one at it', async () => {
    const s = await fixture.parent('Cap below');
    for (let i = 0; i < SESSION_DEVICE_CAP - 1; i++) await seedDevice(fixture.kit.env.DB, s.id);
    expect((await add(s.id, 'Last')).status).toBe(201);
    expect(await count(s.id)).toBe(SESSION_DEVICE_CAP);
    expect((await add(s.id, 'Over')).status).toBe(422);
    expect(await count(s.id)).toBe(SESSION_DEVICE_CAP);
  });

  it('refuses at commit an add that a parallel add pushed over the cap', async () => {
    const s = await fixture.parent('Cap race');
    for (let i = 0; i < SESSION_DEVICE_CAP - 1; i++) await seedDevice(fixture.kit.env.DB, s.id);
    const { result, fired } = await beforeBatch(
      fixture.kit.env,
      'INSERT INTO scanners',
      (db) => seedDevice(db, s.id),
      () => add(s.id, 'Racer'),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(await count(s.id)).toBe(SESSION_DEVICE_CAP);
  });
});
