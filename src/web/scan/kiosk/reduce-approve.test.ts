import { describe, expect, it } from 'vitest';
import { fresh, run, T0 } from './fixtures.test-support.ts';
import type { KioskState } from './types.ts';

const GRANT = { grant: 'g1', expiresAt: T0 + 60_000 };
const DETAILS = {
  ...GRANT,
  staff: { name: 'Jamie K.' },
  guest: { name: 'Sam P.', passType: 'Day pass', reason: 'full' as const },
};

/** A pass scan that was sent to the desk, with the scanId the effect generated. */
function refused(): KioskState {
  const s1 = run(fresh(), [[T0 + 1, { type: 'scan', code: 'P1', method: 'camera' }]]).state;
  return run(s1, [
    [
      T0 + 5,
      {
        type: 'view',
        epoch: s1.epoch,
        source: 'pass',
        scanId: 'sc1',
        view: { screen: 'see_desk', overridable: true },
      },
    ],
  ]).state;
}
const badgeRead = (s: KioskState, at = T0 + 10) =>
  run(s, [[at, { type: 'scan', code: 'B1', method: 'hid' }]]);
const sheet = (approval: object = DETAILS): KioskState => {
  const s = badgeRead(refused()).state;
  return run(s, [
    [
      T0 + 11,
      {
        type: 'view',
        epoch: s.epoch,
        source: 'approve',
        view: { screen: 'staff_approve', approval } as never,
      },
    ],
  ]).state;
};

describe('a read on see-desk', () => {
  it('approves the refused scan', () => {
    const r = badgeRead(refused());
    expect(r.effects).toEqual([
      expect.objectContaining({ t: 'scan', code: 'B1', approves: 'sc1' }),
    ]);
  });

  it('is a plain scan after the refusal went stale', () => {
    const r = badgeRead(refused(), T0 + 5 + 120_001);
    expect(r.effects[0]).not.toHaveProperty('approves');
  });

  it('is a plain scan anywhere else', () => {
    const r = badgeRead(fresh());
    expect(r.effects[0]).not.toHaveProperty('approves');
  });
});

describe('the approval sheet', () => {
  it('shows after a staff_approve answer and keeps the refusal on file', () => {
    const s = sheet();
    expect(s.screen).toMatchObject({ s: 'approve', busy: false, error: null });
    expect(s.lastRefusalId).toBe('sc1');
  });

  it('admit sends the grant once; a second tap while busy sends nothing', () => {
    const s = sheet();
    const r = run(s, [[T0 + 12, { type: 'approveAdmit' }]]);
    expect(r.effects).toEqual([{ t: 'approve', epoch: s.epoch, grant: 'g1' }]);
    expect(run(r.state, [[T0 + 13, { type: 'approveAdmit' }]]).effects).toEqual([]);
  });

  it('a PIN ask shows the pad; the PIN is sent with the grant and the read is never resent', () => {
    const asking = sheet({ ...GRANT, needsPin: true });
    expect(run(asking, [[T0 + 12, { type: 'approveAdmit' }]]).effects).toEqual([]);
    expect(run(asking, [[T0 + 12, { type: 'scan', code: 'B1', method: 'hid' }]]).effects).toEqual(
      [],
    );
    const sent = run(asking, [[T0 + 13, { type: 'approvePin', pin: '246810' }]]);
    expect(sent.effects).toEqual([
      { t: 'approvePin', epoch: asking.epoch, grant: 'g1', pin: '246810' },
    ]);
  });

  it('a stale grant keeps the sheet, blocks admit and takes a new badge read', () => {
    const s = sheet();
    const failed = run(s, [
      [T0 + 12, { type: 'approveFail', epoch: s.epoch, error: 'BADGE_CHALLENGE_INVALID' }],
    ]).state;
    expect(failed.screen).toMatchObject({ s: 'approve', error: 'BADGE_CHALLENGE_INVALID' });
    expect(run(failed, [[T0 + 13, { type: 'approveAdmit' }]]).effects).toEqual([]);
    expect(
      run(failed, [[T0 + 14, { type: 'scan', code: 'B2', method: 'hid' }]]).effects[0],
    ).toMatchObject({
      approves: 'sc1',
    });
  });

  it('Cancel (done) leaves no staff screen and no refusal', () => {
    const r = run(sheet(), [[T0 + 12, { type: 'done' }]]);
    expect(r.state.screen.s).toBe('home');
    expect(JSON.stringify(r.state)).not.toContain('Jamie');
  });

  it('goes home by itself after 20 s without a touch', () => {
    const r = run(sheet(), [[T0 + 11 + 20_001, { type: 'tick' }]]);
    expect(r.state.screen.s).toBe('home');
    expect(JSON.stringify(r.state)).not.toContain('Jamie');
  });

  it('the welcome after admit clears the refusal', () => {
    const s = sheet();
    const r = run(s, [
      [
        T0 + 12,
        {
          type: 'view',
          epoch: s.epoch,
          source: 'approve',
          view: { screen: 'welcome', greet: 'Sam' },
        },
      ],
    ]);
    expect(r.state.lastRefusal).toBeNull();
    expect(r.state.screen.s).toBe('view');
  });
});

describe('a guest pass on see-desk', () => {
  it('draws nothing staff and names no reason', () => {
    const s = refused();
    const dump = JSON.stringify(s.screen);
    for (const word of [
      'already_done',
      'still_inside',
      'full',
      'outside_hours',
      'approval',
      'staff',
    ])
      expect(dump).not.toContain(word);
  });
});

describe('a guest pass read with approves set', () => {
  it('a plain answer gives no approve screen and no staff copy', () => {
    const s = badgeRead(refused()).state;
    const r = run(s, [
      [
        T0 + 12,
        {
          type: 'view',
          epoch: s.epoch,
          source: 'pass',
          scanId: 'sc2',
          view: { screen: 'welcome', greet: 'Sam' },
        },
      ],
    ]);
    expect(r.state.screen.s).toBe('view');
    expect(JSON.stringify(r.state.screen)).not.toMatch(/approval|staff/);
  });
});

describe('a failed grant call', () => {
  it('a stale-coded failure keeps Admit off and does not resend', () => {
    const s = sheet();
    const r = run(s, [
      [T0 + 12, { type: 'approveAdmit' }],
      [T0 + 13, { type: 'approveFail', epoch: s.epoch, error: 'BADGE_CHALLENGE_INVALID' }],
    ]);
    const sc = r.state.screen;
    expect(sc.s === 'approve' && sc.error).toBe('BADGE_CHALLENGE_INVALID');
    const again = run(r.state, [[T0 + 14, { type: 'approveAdmit' }]]);
    expect(again.effects).toEqual([]);
  });
});
