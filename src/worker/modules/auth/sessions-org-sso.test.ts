import { describe, expect, it } from 'vitest';
import { fixtures, makeOrg, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { ManualClock } from '../../platform/clock.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { lifetimeFor, resolveSessionByHash } from './sessions.ts';
import { harness } from './test-support.ts';

const HOUR = 3_600_000;

describe('org sign-on session lifetime and load', () => {
  it('lives 1 h idle and 12 h absolute', () => {
    const life = lifetimeFor(['user'], 'org_sso');
    expect(life.idleMs).toBe(HOUR);
    expect(life.absoluteMs).toBe(12 * HOUR);
  });

  it('loads with its scope org and expires past the idle window', async () => {
    const clock = new ManualClock();
    const h = await harness({}, { clock });
    const f = fixtures(h.env, clock);
    const org = await makeOrg(f);
    const user = await makeUser(f);
    const s = await makeSession(f, { userId: user.id, amr: 'org_sso', scopeOrg: org.id });
    const hash = await sha256Hex(s.cookieValue);
    const live = await resolveSessionByHash(h.env, clock, hash);
    expect(live?.amr).toBe('org_sso');
    expect(live?.scopeOrg).toBe(org.id);
    clock.advance(2 * HOUR);
    expect(await resolveSessionByHash(h.env, clock, hash)).toBeNull();
    h.restore();
  });
});
