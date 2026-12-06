import { describe, expect, it, vi } from 'vitest';
import { ScanApiError } from '../api/scan-api.ts';
import { type EffectEnv, runEffect } from './effects.ts';
import type { KioskEffect } from './types.ts';

function env(api: object) {
  const events: { type: string; [k: string]: unknown }[] = [];
  const scanSent = vi.fn();
  const e = {
    api,
    dispatch: (ev: { type: string }) => events.push(ev),
    signal: () => new AbortController().signal,
    newId: () => 'id-1',
    scanSent,
    state: () => ({ rosterQualifies: true }),
    offlineScan: vi.fn(),
    report: vi.fn(),
  } as unknown as EffectEnv;
  return { e, events, scanSent };
}
const read = { t: 'scan', epoch: 1, code: 'B1', method: 'hid', approves: 'sc1' } as KioskEffect;
const bad = () => new ScanApiError({ status: 400, code: 'VALIDATION', detail: 'x' });

describe('a badge read that approves', () => {
  it('goes out with the refused scanId and never becomes the scan staff are asked to admit', async () => {
    const scan = vi.fn().mockResolvedValue({ screen: 'staff_approve' });
    const { e, scanSent } = env({ scan });
    await runEffect(read, e);
    expect(scan.mock.calls[0]?.[0]).toMatchObject({ approves: 'sc1' });
    expect(scanSent).not.toHaveBeenCalled();
  });

  it('is resent once as a plain scan when the server rejects the field', async () => {
    const scan = vi.fn().mockRejectedValueOnce(bad()).mockResolvedValue({ screen: 'see_desk' });
    const { e, events } = env({ scan });
    await runEffect(read, e);
    expect(scan).toHaveBeenCalledTimes(2);
    expect(scan.mock.calls[1]?.[0]).not.toHaveProperty('approves');
    expect(events.at(-1)?.type).toBe('view');
  });

  it('is not resent on another failure, and never read from the roster', async () => {
    const scan = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const { e, events } = env({ scan });
    await runEffect(read, e);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ type: 'fail' });
  });
});

describe('the grant calls', () => {
  it('send the grant once, with no retry, and report a stale one by its code', async () => {
    const approve = vi
      .fn()
      .mockRejectedValue(
        new ScanApiError({ status: 409, code: 'BADGE_CHALLENGE_INVALID', detail: 'x' }),
      );
    const { e, events } = env({ approve });
    await runEffect({ t: 'approve', epoch: 1, grant: 'g1' } as KioskEffect, e);
    expect(approve).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({
      type: 'approveFail',
      error: 'BADGE_CHALLENGE_INVALID',
    });
  });
});
