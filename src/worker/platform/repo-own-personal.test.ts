import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from '../../../test/helpers/index.ts';
import { setupKit } from '../modules/passes/pass-test-fixtures.ts';
import type { AuthContext } from './auth-types.ts';
import { ForbiddenError } from './errors.ts';
import { assertKeyMayReadOrg } from './repo-own-personal.ts';

let kit: Awaited<ReturnType<typeof setupKit>>;
let personalId: string;

beforeAll(async () => {
  kit = await setupKit();
  const owner = await makeUser(kit.fx);
  personalId = (await makeOrg(kit.fx, { personalUserId: owner.id })).id;
});

const keyOf = (orgId: string | null) => ({ kind: 'api_key', orgId }) as unknown as AuthContext;
const refusal = async (auth: AuthContext, orgId: string) =>
  assertKeyMayReadOrg(kit.env.DB, auth, orgId).then(
    () => null,
    (error: unknown) => error,
  );

describe('assertKeyMayReadOrg', () => {
  it('refuses a platform key on a personal and on an unknown organization alike', async () => {
    const personal = await refusal(keyOf(null), personalId);
    const unknown = await refusal(keyOf(null), 'no-such-org');
    expect(personal).toBeInstanceOf(ForbiddenError);
    expect(personal).toMatchObject({ code: 'ORG_FORBIDDEN' });
    expect((personal as Error).message).toBe((unknown as Error).message);
    expect(unknown).toMatchObject({ code: 'ORG_FORBIDDEN' });
  });

  it('admits a platform key on an ordinary organization', async () => {
    expect(await refusal(keyOf(null), kit.org.id)).toBeNull();
  });

  it('leaves org-bound keys and sessions to their own checks', async () => {
    expect(await refusal(keyOf(personalId), personalId)).toBeNull();
    expect(await refusal({ kind: 'session' } as unknown as AuthContext, personalId)).toBeNull();
  });
});
