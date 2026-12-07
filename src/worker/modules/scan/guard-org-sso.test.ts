import type { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import type { AppBindings } from '../../platform/context.ts';
import type { AppEnv } from '../../platform/env.ts';
import { createGuardHarness, get } from './guard-test-fixtures.ts';

const harness = createGuardHarness();

describe('requireScanActor: org sign-on session', () => {
  let app: Hono<AppBindings>;
  let env: AppEnv;
  let orgId: string;
  beforeEach(async () => {
    ({ app, env } = await harness.build());
    ({ orgId } = harness);
  });

  it('is refused as scanner admin on an undecided route', async () => {
    const sso = harness.fake.orgSso({ scopeOrg: orgId });
    await expectProblem(
      await get(app, env, `/ping?orgId=${orgId}&timeZone=UTC`, {
        ...sso,
        'x-passbook-scan-admin': '1',
      }),
      403,
      'ORG_SSO_SCOPE',
    );
  });

  it('is refused when it names a scanner setup', async () => {
    const sso = harness.fake.orgSso({ scopeOrg: orgId });
    await expectProblem(
      await get(app, env, `/ping?setupId=nope&orgId=${orgId}&timeZone=UTC`, sso),
      403,
      'ORG_SSO_SCOPE',
    );
  });

  it('leaves a Polaris session as scanner admin unchanged', async () => {
    const res = await get(app, env, `/ping?orgId=${orgId}&timeZone=UTC`, {
      ...harness.fake.admin(),
      'x-passbook-scan-admin': '1',
    });
    expect(res.status).toBe(200);
  });
});
