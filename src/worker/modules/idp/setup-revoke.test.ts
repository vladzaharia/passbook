import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { makeApiKey, makeSession, makeUser } from '../../../../test/helpers/index.ts';
import { RevokeScimSchema } from '../../../shared/contracts/idp-setup.ts';
import { all, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { f } from './ops-test-fixtures.ts';
import { activateScimToken, mintScimToken } from './scim-tokens.ts';
import { admin, installSetupRig, rig, start } from './setup-test-fixtures.ts';

installSetupRig();

const REVOKE = '/api/v1/platform/idp/scim-token/revoke';
const audits = () =>
  all(rig.h.env.DB, "SELECT 1 FROM audit_log WHERE action = 'idp.scim_token_revoked'");

describe('POST /platform/idp/scim-token/revoke', () => {
  it('needs a platform admin signed in with Polaris ID, recently', async () => {
    const key = await makeApiKey(f());
    await expectProblem(await start(REVOKE, 'POST', key.headers), 403, 'PERSON_REQUIRED');
    await expectProblem(
      await start(REVOKE, 'POST', (await admin(['admin', 'user'], 'magic_link')).headers),
      403,
      'IDP_SIGN_IN_REQUIRED',
    );
    const user = await makeUser(f());
    const old = await makeSession(f(), {
      userId: user.id,
      roles: ['admin', 'user'],
      authTime: rig.h.clock.now() - 3 * 3600_000,
    });
    await expectProblem(await start(REVOKE, 'POST', old.headers), 403, 'STEP_UP_REQUIRED');
    expect(await audits()).toHaveLength(0);
  });

  it('retires the live tokens once, audits once, and answers a repeat with revoked:false', async () => {
    await run(rig.h.env.DB, "DELETE FROM audit_log WHERE action = 'idp.scim_token_revoked'");
    const ctx = createServiceContext(rig.h.env);
    const { id } = await mintScimToken(ctx, 'actor-1');
    await activateScimToken(ctx, id);
    const a = await admin();
    const first = await start(REVOKE, 'POST', a.headers);
    expect(first.status).toBe(200);
    expect(RevokeScimSchema.parse(await first.json())).toEqual({ revoked: true });
    expect(await audits()).toHaveLength(1);
    const again = await start(REVOKE, 'POST', a.headers);
    expect(RevokeScimSchema.parse(await again.json())).toEqual({ revoked: false });
    expect(await audits()).toHaveLength(1);
  });
});
