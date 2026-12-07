import { beforeAll, describe, expect, it } from 'vitest';
import { exists } from '../../platform/authority-cond.ts';
import { all, first } from '../../platform/db.ts';
import type { IssuedPass } from '../passes/repo-map.ts';
import { accessTemplate } from './access-test-fixtures.ts';
import { act as actService } from './act.ts';
import { kit, setupActionFixture } from './act-test-fixtures.ts';
import { scannerActor, withRole } from './actor.ts';
import { inNow, placeRow, trackedZone, zoneDoor } from './occupancy-scan-test-fixtures.ts';
import { getScanner } from './repo-device.ts';
import { readScannerScope } from './repo-scope.ts';
import { codeOf, key, proofedScanActor } from './test-kit.ts';

beforeAll(setupActionFixture);

/** A read condition that never holds: a grant that died after the answer was read. */
const DEAD = exists('scan_gates', { pass_id: 'no-such-pass' });

/** The door's own actor, as the commit sees it, and a scan that carries `gateConds`. */
async function deadScan(scannerId: string, pass: IssuedPass, actionId: string) {
  const row = await getScanner(kit.env.DB, scannerId);
  if (!row) throw new Error('Missing scanner');
  const scope = await readScannerScope(kit.env.DB, row, null);
  const actor = await proofedScanActor(
    kit.ctx,
    withRole(scannerActor(kit.ctx, row, 'live', 'cookie', scope), null),
  );
  return (
    await actService(kit.ctx, actor, {
      idempotencyKey: key(),
      input: codeOf(pass),
      clientTs: kit.clock.now(),
      actionId,
      gateConds: [DEAD],
    })
  ).outcome;
}

const rowsOf = (sql: string, params: string[]) => all(kit.env.DB, sql, params);

describe('a scan with a dead gate condition moves nothing', () => {
  it('a value action leaves the pass, gate and presence alone and records no ok', async () => {
    const t = await kit.scanTemplate('Once add', {
      actions: [
        {
          id: 'add',
          label: 'Add',
          kind: 'add',
          input: 'balance',
          amount: 1,
          repeat: 'once',
          minRole: 'door',
        },
      ],
    });
    const s = await kit.scanner({ templateIds: [t] });
    const pass = await kit.scanPass(t, { balance: 0 });
    const outcome = await deadScan(s.id, pass, 'add');
    expect(outcome.kind).toBe('heads_up');
    const row = await first<{ personalization: string }>(
      kit.env.DB,
      'SELECT personalization FROM passes WHERE id = ?',
      [pass.id],
    );
    expect(JSON.parse(row?.personalization ?? '{}')).toMatchObject({ balance: 0 });
    expect(await rowsOf('SELECT 1 FROM scan_gates WHERE pass_id = ?', [pass.id])).toEqual([]);
    expect(await rowsOf('SELECT 1 FROM scan_presence WHERE pass_id = ?', [pass.id])).toEqual([]);
    expect(
      await rowsOf("SELECT 1 FROM scans WHERE pass_id = ? AND outcome = 'ok'", [pass.id]),
    ).toEqual([]);
  });

  it('a tracked zone keeps its occupancy and the gate stays unwritten', async () => {
    const tpl = await accessTemplate();
    const gym = await trackedZone({ occupancy: 'track' });
    const d = await zoneDoor(tpl, [gym]);
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    const outcome = await deadScan(d.scanner.id, pass, 'check_in');
    expect(outcome.kind).toBe('heads_up');
    expect(await inNow(gym)).toBe(0);
    expect(await placeRow(pass.id, gym)).toBeNull();
    expect(await rowsOf('SELECT 1 FROM scan_gates WHERE pass_id = ?', [pass.id])).toEqual([]);
  });
});
