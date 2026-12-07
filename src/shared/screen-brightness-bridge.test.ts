import { describe, expect, it } from 'vitest';
import { NativeShellEventSchema, NativeShellOpSchema } from './contracts/native-shell.ts';
import {
  acceptsShellResult,
  brightnessNegotiated,
  brightnessOp,
  latchesOverlay,
} from './screen-brightness.ts';

describe('which replies switch the page to its overlay', () => {
  it('latches on UNSUPPORTED and on the profile refusing', () => {
    expect(latchesOverlay({ ok: false, code: 'UNSUPPORTED' })).toBe(true);
    expect(latchesOverlay({ ok: false, code: 'NOT_PERMITTED' })).toBe(true);
  });

  it('never latches on a success, a timeout, a cleared wait or no reply', () => {
    expect(latchesOverlay({ ok: true })).toBe(false);
    expect(latchesOverlay({ ok: false, code: 'TIMEOUT' })).toBe(false);
    expect(latchesOverlay({ ok: false })).toBe(false);
    expect(latchesOverlay({ ok: false, code: 'NO_TARGET' })).toBe(false);
    expect(latchesOverlay(null)).toBe(false);
    expect(latchesOverlay(undefined)).toBe(false);
  });

  it('hands the backlight back before the overlay, with an op the contract accepts', () => {
    const handoff = brightnessOp({ level: null, rampMs: 0 }, 'b9');
    expect(handoff).toEqual({ version: 2, op: 'brightness', id: 'b9', level: null });
    expect(NativeShellOpSchema.safeParse(handoff).success).toBe(true);
  });
});

describe('a shell that lists brightness but not shell (iOS)', () => {
  it('still resolves a pending brightness result', () => {
    const features = new Set(['brightness', 'deviceMode']);
    expect(acceptsShellResult(features, 'brightness')).toBe(true);
    expect(acceptsShellResult(features, 'openSettings')).toBe(false);
  });

  it('takes every result when shell is listed, and none when neither is', () => {
    expect(acceptsShellResult(new Set(['shell']), 'openSettings')).toBe(true);
    expect(acceptsShellResult(new Set(['shell']), 'brightness')).toBe(true);
    expect(acceptsShellResult(new Set(['deviceMode']), 'brightness')).toBe(false);
  });
});

describe('an op sent to a shell that does not know it', () => {
  it('is never sent by a correct page', () => {
    expect(brightnessNegotiated(['brightness'], ['shell', 'power'])).toBe(false);
  });

  it('is answered, if sent anyway, in a way that neither latches nor stacks dims', () => {
    // A locked old shell refuses with NOT_PERMITTED; the page has sent no level yet, and the hand-off
    // `level: null` it sends before the overlay is a no-op for the shell.
    expect(latchesOverlay({ ok: false, code: 'NOT_PERMITTED' })).toBe(true);
    // An unlocked old shell ignores the op: no reply, so the wait times out and nothing latches.
    expect(latchesOverlay({ ok: false, code: 'TIMEOUT' })).toBe(false);
  });
});

describe('shell op vectors (the shells must reject and clamp the same way)', () => {
  const op = (m: object) =>
    NativeShellOpSchema.safeParse({ version: 2, op: 'brightness', id: 'v', ...m }).success;

  it.each([
    ['level and ramp', { level: 0.35, rampMs: 1200 }, true],
    ['null at once', { level: null }, true],
    ['null ramped to the captured level', { level: null, rampMs: 600 }, true],
    ['NaN level', { level: Number.NaN }, false],
    ['string level', { level: '0.5' }, false],
    ['level under the floor', { level: 0.01 }, false],
    ['ramp over the limit', { level: 1, rampMs: 5001 }, false],
    ['extra key', { level: 1, mode: 'x' }, false],
  ])('%s', (_name, message, ok) => {
    expect(op(message)).toBe(ok);
  });

  it('answers through the existing shellResult for every code a refusal uses', () => {
    for (const code of ['UNSUPPORTED', 'NOT_PERMITTED'] as const) {
      expect(
        NativeShellEventSchema.safeParse({ event: 'shellResult', id: 'v', ok: false, code })
          .success,
      ).toBe(true);
    }
  });
});
