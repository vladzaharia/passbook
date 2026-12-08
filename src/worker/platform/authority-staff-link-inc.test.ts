import { describe, expect, it } from 'vitest';
import type { Principal } from './authority-principal.ts';
import { staffLinkBind } from './authority-staff-link.ts';

const NOW = 1_000_000;
const principal: Principal = {
  kind: 'staff_link',
  userId: 'u1',
  sessionIdHash: 'h',
  orgId: 'o1',
  staffId: 'st1',
  scanningSessionId: 'ss1',
  mode: 'test',
};
const rebindSet = {
  staff_via: 'link',
  staff_id: 'st1',
  staff_level: null,
  staff_step_level: null,
  staff_step_seen_at: null,
  staff_badge_id: null,
  staff_badge_credential_generation: null,
  staff_badge_lifecycle_generation: null,
  staff_since: NOW,
  staff_seen_at: NOW,
  staff_confirmed_at: NOW,
};
const rebind = (inc: string[]) =>
  staffLinkBind(
    { principal, target: 'sc1' },
    'scanners',
    { id: 'sc1' },
    { set: rebindSet, inc },
    NOW,
  );

describe('staff link rebind increments', () => {
  it('allows setup_revision, and no increment at all', () => {
    expect(rebind(['setup_revision'])).toBe(true);
    expect(rebind([])).toBe(true);
  });

  it.each([['auth_epoch'], ['settings'], ['staff_auth_epoch']])(
    'refuses an increment on %s',
    (c) => {
      expect(() => rebind([c])).toThrow(/increments only the setup revision/);
      expect(() => rebind(['setup_revision', c])).toThrow(/increments only the setup revision/);
    },
  );
});
