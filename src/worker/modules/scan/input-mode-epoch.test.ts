import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeOrg, makeScanner } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';

const db = env.DB;
const configEpoch = async (id: string) =>
  (await first<{ v: number }>(db, 'SELECT config_epoch AS v FROM scanners WHERE id = ?', [id]))
    ?.v ?? -1;

describe('scanning_devices.input_mode', () => {
  it('moves the scanner config_epoch; a repeated value does not', async () => {
    const fx = fixtures(await makeEnv());
    const org = await makeOrg(fx);
    await makeScanner(fx, { orgId: org.id });
    const id =
      (
        await first<{ id: string }>(db, 'SELECT id FROM scanners WHERE org_id = ? LIMIT 1', [
          org.id,
        ])
      )?.id ?? '';
    const sessionId = fx.ids.id();
    await run(
      db,
      "INSERT INTO scanning_sessions (id, org_id, mode, name, settings, time_zone, created_at, updated_at) VALUES (?, ?, 'live', 'S', '{}', 'UTC', 1, 1)",
      [sessionId, org.id],
    );
    await run(
      db,
      "INSERT INTO scanning_devices (scanner_id, session_id, org_id, mode) VALUES (?, ?, ?, 'live')",
      [id, sessionId, org.id],
    );
    const attached = await configEpoch(id);
    await run(db, "UPDATE scanning_devices SET input_mode = 'auto' WHERE scanner_id = ?", [id]);
    expect(await configEpoch(id)).toBe(attached);
    await run(db, "UPDATE scanning_devices SET input_mode = 'keys' WHERE scanner_id = ?", [id]);
    const afterKeys = await configEpoch(id);
    expect(afterKeys).toBeGreaterThan(attached);
    await run(db, 'UPDATE scanning_devices SET reported_at = 9 WHERE scanner_id = ?', [id]);
    expect(await configEpoch(id)).toBe(afterKeys);
  });
});
