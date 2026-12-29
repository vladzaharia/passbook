import { expect, it } from 'vitest';
import { makeEnv } from '../../../../test/helpers/index.ts';
import { Binds } from '../../platform/authority-principal.ts';
import { first } from '../../platform/db.ts';
import { profilePolicyChecks } from './repo-profile-policy-pins.ts';
import type { NewPassRow } from './repo-write-types.ts';

it('refuses missing, changed and retired policy pins in the issuance grant', async () => {
  const { DB } = await makeEnv();
  const check = { policyId: 'p', policyVersion: 1, required: true, askAt: 'when_added' };
  const manifest = JSON.stringify({ scan: { profileChecks: [check] } });
  const pin = {
    id: 'pin',
    policy: { policyId: 'p', version: 1 },
    termsJson: '{}',
    required: true,
    askAt: 'when_added',
  };
  const row = {
    templateId: 'template',
    templateVersion: 'v1',
    profilePolicies: [pin],
  } as unknown as NewPassRow;
  // Statement-local rows allow each gate to see exactly one change, with real D1 bind semantics.
  async function evaluate(input: NewPassRow, retired: number | null = null) {
    const results = [];
    for (const check of profilePolicyChecks(input)) {
      const binds = new Binds();
      const sql = check.ok(binds, 'org_mode');
      const row = await first<{ ok: number }>(
        DB,
        `WITH template_versions(template_id,version,manifest) AS (VALUES ('template','v1',?)),
         profile_sharing_policies(org_id,mode,policy_id,version,terms_json,retired_at)
           AS (VALUES ('org','test','p',1,'{}',?))
       SELECT (${sql}) AS ok FROM (SELECT 'org' AS org_id,'test' AS mode) a`,
        [manifest, retired, ...binds.params],
      );
      results.push(row?.ok);
    }
    return results;
  }
  expect(await evaluate(row)).toEqual([1, 1, 1]);
  expect(await evaluate({ ...row, profilePolicies: [] })).toEqual([0]);
  expect(
    (await evaluate({ ...row, profilePolicies: [{ ...pin, askAt: 'first_scan' } as never] }))[1],
  ).toBe(0);
  expect((await evaluate(row, 1))[2]).toBe(0);
});
