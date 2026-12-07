import { expect } from 'vitest';
import { LIVECODE_PERSONA_IDS } from '../../../shared/staff-training/livecode-cases.ts';
import { all, first, run } from '../../platform/db.ts';
import { headers, liveSession, sync } from './practice-test-fixtures.ts';
import { kit } from './repo-pairing-authority-split-test-fixtures.ts';
import { key } from './test-kit.ts';

export const body = (input: unknown) => ({
  idempotencyKey: key(),
  input,
  clientTs: kit.clock.now(),
});

export async function setup() {
  const live = await liveSession();
  const { status, body: kitBody } = await sync(await headers(), live);
  expect([status, kitBody]).toMatchObject([200, {}]);
  const device = await kit.scanner({ mode: 'test' });
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
     SELECT id,?,org_id,mode,'phone','phone','{}' FROM scanners WHERE id=?`,
    [kitBody.testSessionId, device.id],
  );
  const codes = new Map<string, { id: string; code: string }>();
  for (const persona of LIVECODE_PERSONA_IDS) {
    const row = await first<{ id: string; scan_code: string }>(
      kit.env.DB,
      `SELECT p.id, p.scan_code FROM passes p JOIN scan_practice_passes sp ON sp.pass_id=p.id
       WHERE sp.live_session_id=? AND sp.persona_id=?`,
      [live, persona],
    );
    codes.set(persona, { id: row?.id ?? '', code: row?.scan_code ?? '' });
  }
  return { device, codes, testSessionId: kitBody.testSessionId as string, live };
}

export const counts = async () => ({
  misses: await all<{ key: string; count: number }>(
    kit.env.DB,
    "SELECT key, count FROM counters WHERE key LIKE 'scan:miss:%' ORDER BY key",
  ),
  scans: (await first<{ n: number }>(kit.env.DB, 'SELECT COUNT(*) n FROM scans'))?.n,
});
