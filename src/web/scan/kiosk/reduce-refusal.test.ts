import { describe, expect, it } from 'vitest';
import { fresh, run, T0 } from './fixtures.test-support.ts';

const sent = (s: ReturnType<typeof fresh>) =>
  run(s, [[T0 + 1, { type: 'scan', code: 'P1', method: 'camera' }]]).state;

describe('the last refusal', () => {
  it('is remembered when a pass scan is sent to the desk, and cleared by the next answer', () => {
    const s1 = sent(fresh());
    const refused = run(s1, [
      [
        T0 + 5,
        {
          type: 'view',
          epoch: s1.epoch,
          source: 'pass',
          view: { screen: 'see_desk', overridable: true },
        },
      ],
    ]).state;
    expect(refused.lastRefusal).toBe(T0 + 5);
    const s2 = sent(refused);
    const ok = run(s2, [
      [
        T0 + 9,
        { type: 'view', epoch: s2.epoch, source: 'pass', view: { screen: 'welcome', greet: 'M' } },
      ],
    ]).state;
    expect(ok.lastRefusal).toBeNull();
  });

  it('is not remembered when the desk cannot lift the refusal', () => {
    const s1 = sent(fresh());
    const refused = run(s1, [
      [
        T0 + 5,
        {
          type: 'view',
          epoch: s1.epoch,
          source: 'pass',
          view: { screen: 'see_desk', overridable: false },
        },
      ],
    ]).state;
    expect(refused.lastRefusal).toBeNull();
  });

  it('is not set by a miss in Find me, and survives opening the staff pad', () => {
    const s = run(fresh(), [[T0 + 1, { type: 'open', to: 'lookup', kind: 'email' }]]).state;
    const missed = run(s, [
      [T0 + 2, { type: 'view', epoch: s.epoch, source: 'lookup', view: { screen: 'see_desk' } }],
    ]).state;
    expect(missed.lastRefusal).toBeNull();
    const withRefusal = { ...fresh(), lastRefusal: T0 };
    expect(run(withRefusal, [[T0 + 3, { type: 'open', to: 'staff' }]]).state.lastRefusal).toBe(T0);
  });
});
