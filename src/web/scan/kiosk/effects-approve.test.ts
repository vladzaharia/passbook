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
    state: () => ({ screen: { s: 'approve' }, rosterQualifies: true }),
    offlineScan: vi.fn(),
    report: vi.fn(),
  } as unknown as EffectEnv;
  return { e, events, scanSent };
}
const read = { t: 'scan', epoch: 1, code: 'B1', method: 'hid', approves: 'sc1' } as KioskEffect;
const bad = () => new ScanApiError({ status: 422, code: 'VALIDATION', detail: 'x' });

describe('a badge read that approves', () => {
  it('goes out with the refused scanId and never becomes the scan staff are asked to admit', async () => {
    const scan = vi.fn().mockResolvedValue({ screen: 'staff_approve' });
    const { e, scanSent } = env({ scan });
    await runEffect(read, e);
    expect(scan.mock.calls[0]?.[0]).toMatchObject({ approves: 'sc1' });
    expect(scanSent).not.toHaveBeenCalled();
  });

  it('is sent once on a 422 and ends the attempt', async () => {
    const scan = vi.fn().mockRejectedValue(bad());
    const { e, events } = env({ scan });
    await runEffect(read, e);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(events.at(-1)?.type).toBe('fail');
  });

  it('is not resent on a 400, which is not the field being unknown', async () => {
    const scan = vi
      .fn()
      .mockRejectedValue(new ScanApiError({ status: 400, code: 'VALIDATION', detail: 'x' }));
    const { e } = env({ scan });
    await runEffect(read, e);
    expect(scan).toHaveBeenCalledTimes(1);
  });

  it('a guest pass read with approves set is the scan admit-last takes', async () => {
    const scan = vi.fn().mockResolvedValue({ screen: 'welcome' });
    const { e, scanSent, events } = env({ scan });
    await runEffect(read, e);
    expect(scanSent).toHaveBeenCalledWith('id-1');
    expect(events.at(-1)).toMatchObject({ type: 'view', scanId: 'id-1' });
  });

  it('a refused badge read is not that scan', async () => {
    const scan = vi.fn().mockResolvedValue({ screen: 'see_desk', staffNote: 'not_accepted' });
    const { e, scanSent } = env({ scan });
    await runEffect(read, e);
    expect(scanSent).not.toHaveBeenCalled();
  });

  it('is not resent on another failure, and never read from the roster', async () => {
    const scan = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const { e, events } = env({ scan });
    await runEffect(read, e);
    expect(scan).toHaveBeenCalledTimes(1);
    expect(events.at(-1)).toMatchObject({ type: 'fail' });
  });
});

describe('a failed staff sign-in', () => {
  it('reports a sign-out that also fails', async () => {
    const signOutError = new TypeError('Failed to fetch');
    const api = {
      staffSignIn: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
      staffSignOut: vi.fn().mockRejectedValue(signOutError),
    };
    const { e, events } = env(api);
    await runEffect({ t: 'staffSignIn', epoch: 1, pin: '123456' } as unknown as KioskEffect, e);
    expect(e.report).toHaveBeenCalledWith('kiosk.staff_sign_out_failed', signOutError);
    expect(events.at(-1)).toMatchObject({ type: 'staffFail' });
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

  it('a network or 5xx failure is never resent and reads as a stale grant', async () => {
    for (const err of [
      new TypeError('Failed to fetch'),
      new ScanApiError({ status: 502, code: 'x', detail: 'x' }),
    ]) {
      const approve = vi.fn().mockRejectedValue(err);
      const { e, events } = env({ approve });
      await runEffect({ t: 'approve', epoch: 1, grant: 'g1' } as KioskEffect, e);
      expect(approve).toHaveBeenCalledTimes(1);
      expect(events.at(-1)).toMatchObject({ error: 'BADGE_CHALLENGE_INVALID' });
    }
  });
});
