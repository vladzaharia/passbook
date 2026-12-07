import { describe, expect, it } from 'vitest';
import { buildsUnscopedActor } from './check-org-actor.ts';

const ROUTE = 'src/worker/modules/scan/guard.ts';

describe('check-org-actor', () => {
  it.each([
    ['a call', 'const a = OrgActor.unscoped(userId);'],
    ['a method call', 'x.unscoped(u)'],
    ['a destructure', 'const { unscoped } = OrgActor; unscoped(u);'],
    ['a bracket access', "OrgActor['unscoped'](u);"],
    ['an alias', 'const f = OrgActor.unscoped;'],
    ['a literal null scope', 'const a = { userId: u, scopeOrg: null };'],
    ['a literal passed to orgActorOf', 'orgActorOf({ userId: row.user_id });'],
  ])('fails on %s', (_name, code) => {
    for (const path of [
      ROUTE,
      'src/worker/modules/orgs/pass-setup.ts',
      'src/worker/platform/auth.ts',
      'src/worker/jobs/queue.ts',
      'src/worker/jobs/cron-extra.ts',
      'src/worker/modules/status/cron-check.ts',
    ])
      expect(buildsUnscopedActor(path, code)).toBe(true);
  });

  it('allows tests, the definition and the reviewed job handlers by exact path', () => {
    const code = 'const a = OrgActor.unscoped(userId);';
    for (const path of [
      'src/worker/modules/orgs/org-actor.ts',
      'src/worker/modules/orgs/membership.test.ts',
      'src/worker/modules/wallet-providers/wallet-reissue.ts',
      'src/worker/modules/prints/jobs.ts',
    ])
      expect(buildsUnscopedActor(path, code)).toBe(false);
  });

  it('ignores comments and other calls', () => {
    expect(buildsUnscopedActor(ROUTE, '// OrgActor.unscoped(userId)')).toBe(false);
    expect(buildsUnscopedActor(ROUTE, 'const a = orgActorOf(auth);')).toBe(false);
  });
});
