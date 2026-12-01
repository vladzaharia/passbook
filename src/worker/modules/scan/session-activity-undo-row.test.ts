import { describe, expect, it } from 'vitest';
import {
  activityFixture,
  consoleRows,
  deviceRows,
} from './repo-session-activity-authority-test-fixtures.ts';
import { key } from './test-kit.ts';

/** An undo marks the original row undone; it never adds a row of its own. */
describe('session activity: undo', () => {
  it('lists the undone scan once, as undone, with no extra row', async () => {
    const f = await activityFixture();
    f.kit.clock.advance(1);
    const res = await f.kit.post(f.scanner.headers, `/scans/${f.scanId}/undo`, {
      idempotencyKey: key(),
    });
    expect(res.status).toBe(200);
    const device = await deviceRows(await f.device());
    expect(device).toHaveLength(1);
    expect(device[0]).toMatchObject({ scanId: f.scanId, outcome: 'undone' });
    const console = await consoleRows(await f.console());
    expect(console).toHaveLength(1);
    expect(console[0]).toMatchObject({ outcome: 'undone' });
    // An admitted row always names a pass: no pass-less "checked in".
    for (const row of [...device, ...console])
      if (row.outcome === 'ok') expect(row.passId).not.toBeNull();
  });
});
