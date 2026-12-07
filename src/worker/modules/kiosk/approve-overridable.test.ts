import { beforeEach, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from '../scan/badge-flow-test-fixtures.ts';
import { approveHelpers } from './approve-test-fixtures.ts';

let f: FlowKit;
beforeEach(async () => {
  f = await flowKit();
  await setLimit(f.db, f.kit.org.id, 'scanning.selfCheckIn', 1);
});
const { kiosk, view, scan, refused, approvedAdmits } = approveHelpers(() => f);

const spent = async (grant: string | undefined) =>
  (
    await first<{ consumed_at: number | null }>(
      f.db,
      'SELECT consumed_at FROM scan_badge_challenges WHERE id = ?',
      [grant ?? ''],
    )
  )?.consumed_at;
const code = async (res: Response) => [res.status, ((await res.json()) as { code: string }).code];
const setFlag = (scanId: string, value: 0 | 1 | null) =>
  run(f.db, 'UPDATE scans SET refusal_overridable = ? WHERE org_id = ? AND idempotency_key = ?', [
    value,
    f.kit.org.id,
    scanId,
  ]);

describe('the stored refusal flag decides the override', () => {
  it('a gate soft reason is stored as overridable', async () => {
    const k = await kiosk();
    await refused(k);
    expect(
      await f.countOf(
        'scans',
        "refusal_overridable = 1 AND reason = 'already_done' AND org_id = ?",
        [f.kit.org.id],
      ),
    ).toBeGreaterThan(0);
  });

  it('a row from before the column (NULL) is not overridable', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    const r = await refused(k);
    await setFlag(r.scanId, null);
    expect((await view(await scan(k, read.code, r.scanId))).staffNote).toBe('not_accepted');
    expect(await approvedAdmits()).toBe(0);
  });

  it('the PIN step is turned away with 409 and the grant unspent', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    const r = await refused(k);
    const asked = await view(await scan(k, read.code, r.scanId));
    await setFlag(r.scanId, 0);
    const res = await f.post(k, '/kiosk/approve/pin', {
      grant: asked.approval?.grant,
      pin: '482913',
    });
    expect(await code(res)).toEqual([409, 'KIOSK_REFUSAL_NOT_OVERRIDABLE']);
    expect(await spent(asked.approval?.grant)).toBeNull();
    expect(await approvedAdmits()).toBe(0);
  });
});
