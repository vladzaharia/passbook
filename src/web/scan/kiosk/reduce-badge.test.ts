import { describe, expect, it } from 'vitest';
import { fresh, run, T0 } from './fixtures.test-support.ts';

const pad = () => run(fresh(), [[T0 + 1, { type: 'open', to: 'staff' }]]).state;

describe('a read on the staff pad is a badge sign-in', () => {
  it('sends the read as a badge, not a pass, and goes busy', () => {
    const r = run(pad(), [[T0 + 2, { type: 'scan', code: 'B1', method: 'hid' }]]);
    expect(r.state.screen).toMatchObject({ s: 'staff', busy: true });
    expect(r.effects).toEqual([
      { t: 'staffBadge', epoch: r.state.epoch, code: 'B1', method: 'hid' },
    ]);
  });

  it('takes one read at a time', () => {
    const busy = run(pad(), [[T0 + 2, { type: 'scan', code: 'B1', method: 'hid' }]]).state;
    const r = run(busy, [[T0 + 3, { type: 'scan', code: 'B2', method: 'hid' }]]);
    expect(r.effects).toEqual([]);
  });

  it('a PIN challenge asks for the PIN, and the PIN answers the challenge', () => {
    const busy = run(pad(), [[T0 + 2, { type: 'scan', code: 'B1', method: 'camera' }]]).state;
    const asked = run(busy, [
      [
        T0 + 3,
        { type: 'staffChallenge', epoch: busy.epoch, challenge: 'ch1', expiresAt: T0 + 60_000 },
      ],
    ]).state;
    expect(asked.screen).toMatchObject({
      s: 'staff',
      busy: false,
      challenge: { id: 'ch1', expiresAt: T0 + 60_000 },
    });
    // a read while the PIN is asked for is not resent
    expect(run(asked, [[T0 + 4, { type: 'scan', code: 'B1', method: 'camera' }]]).effects).toEqual(
      [],
    );
    const sent = run(asked, [[T0 + 5, { type: 'staffPin', pin: '246810' }]]);
    expect(sent.effects).toEqual([
      { t: 'staffSignIn', epoch: asked.epoch, pin: '246810', challenge: 'ch1' },
    ]);
  });

  it('a refusal clears the challenge and counts', () => {
    const asked = run(run(pad(), [[T0 + 2, { type: 'scan', code: 'B1', method: 'nfc' }]]).state, [
      [T0 + 3, { type: 'staffChallenge', epoch: 0, challenge: 'ch1', expiresAt: T0 + 60_000 }],
    ]).state;
    const failed = run(asked, [
      [T0 + 4, { type: 'staffFail', epoch: asked.epoch, error: 'PIN_INVALID' }],
    ]).state;
    expect(failed.screen).toMatchObject({ challenge: null, refusals: 1, error: 'PIN_INVALID' });
  });
});
