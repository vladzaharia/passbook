import { describe, expect, it } from 'vitest';
import { buildsUnscopedActor } from './check-org-actor.ts';

const CALL = 'const a = OrgActor.unscoped(userId);';

describe('check-org-actor', () => {
  it('fails on an unscoped actor built in a route, service or module', () => {
    for (const path of [
      'src/worker/modules/scan/guard.ts',
      'src/worker/modules/orgs/pass-setup.ts',
      'src/worker/platform/auth.ts',
    ])
      expect(buildsUnscopedActor(path, CALL)).toBe(true);
    expect(buildsUnscopedActor('src/worker/modules/scan/guard.ts', 'x.unscoped(u)')).toBe(true);
  });

  it('allows jobs, workflows, cron, tests, the definition and the reviewed file', () => {
    for (const path of [
      'src/worker/jobs/queue.ts',
      'src/worker/workflows/bulk-reissue.ts',
      'src/worker/jobs/cron.ts',
      'src/worker/modules/orgs/org-actor.ts',
      'src/worker/modules/orgs/membership.test.ts',
      'src/worker/modules/wallet-providers/wallet-reissue-starter.ts',
    ])
      expect(buildsUnscopedActor(path, CALL)).toBe(false);
  });

  it('ignores comments and other calls', () => {
    const path = 'src/worker/modules/scan/guard.ts';
    expect(buildsUnscopedActor(path, '// OrgActor.unscoped(userId)')).toBe(false);
    expect(buildsUnscopedActor(path, 'const a = orgActorOf(auth);')).toBe(false);
  });
});
