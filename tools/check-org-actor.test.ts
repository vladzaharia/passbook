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
    ['a destructure rename', 'const { unscoped: mk } = OrgActor;'],
    ['an optional call', 'OrgActor.unscoped?.(u);'],
    ['a bang call', 'OrgActor.unscoped!(u);'],
    ['a .call', 'OrgActor.unscoped.call(null, u);'],
    ['a template index', 'OrgActor[`unscoped`](u);'],
    ['a bare reference', 'const f = [OrgActor.unscoped];'],
    ['a quoted null scope', "const a = { 'scopeOrg': null, userId: u };"],
    ['an undefined scope', 'const a = { userId: u, scopeOrg: undefined };'],
    ['a cast', 'const a = x as OrgActor;'],
    ['a double cast', 'const a = { userId: u } as unknown as OrgActor;'],
    ['an angle cast', 'const a = <OrgActor>x;'],
    ['a leading spread', 'const b: OrgActor = { ...actor, scopeOrg: other };'],
    ['a tight spread', 'const b: OrgActor = {...orgActor, userId: other};'],
    ['a trailing spread', 'const b: OrgActor = { userId: u, ...starterActor };'],
    ['a member spread', 'const b: OrgActor = { ...ctx.actor };'],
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
      'src/worker/modules/wallet-providers/wallet-reissue-job.ts',
      'src/worker/modules/prints/jobs.ts',
    ])
      expect(buildsUnscopedActor(path, code)).toBe(false);
  });

  it('ignores comments and other calls', () => {
    expect(buildsUnscopedActor(ROUTE, '// OrgActor.unscoped(userId)')).toBe(false);
    expect(buildsUnscopedActor(ROUTE, 'const a = orgActorOf(auth);')).toBe(false);
    expect(buildsUnscopedActor(ROUTE, 'const b = { ...options, ...actorName };')).toBe(false);
    expect(buildsUnscopedActor(ROUTE, 'const b = { ...actor };')).toBe(false);
    expect(buildsUnscopedActor(ROUTE, 'f(): Promise<OrgActor> { return g<OrgActor>(); }')).toBe(
      false,
    );
    expect(
      buildsUnscopedActor(
        ROUTE,
        'const o: OrgActor = x; const b = { ...actor.settings, ...auditActor(a) };',
      ),
    ).toBe(false);
  });

  it('no longer exempts the request-path reissue file', () => {
    expect(
      buildsUnscopedActor(
        'src/worker/modules/wallet-providers/wallet-reissue.ts',
        'OrgActor.unscoped(u);',
      ),
    ).toBe(true);
  });
});
