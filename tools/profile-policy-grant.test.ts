import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { profilePolicyChecks } from '../src/worker/modules/passes/repo-profile-policy-pins.ts';
import type { NewPassRow } from '../src/worker/modules/passes/repo-write-types.ts';
import { Binds } from '../src/worker/platform/authority-principal.ts';

it('refuses missing, changed and retired policy pins in the issuance grant', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE template_versions (template_id TEXT, version TEXT, manifest TEXT);
    CREATE TABLE profile_sharing_policies (org_id TEXT, mode TEXT, policy_id TEXT, version INTEGER, terms_json TEXT, retired_at INTEGER);`);
  const check = { policyId: 'p', policyVersion: 1, required: true, askAt: 'when_added' };
  const manifest = JSON.stringify({ scan: { profileChecks: [check] } });
  db.prepare('INSERT INTO template_versions VALUES (?, ?, ?)').run('template', 'v1', manifest);
  db.prepare('INSERT INTO profile_sharing_policies VALUES (?, ?, ?, ?, ?, NULL)').run(
    'org',
    'test',
    'p',
    1,
    '{}',
  );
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
  const evaluate = (input: NewPassRow) =>
    profilePolicyChecks(input).map((test) => {
      const binds = new Binds();
      const sql = test.ok(binds, 'org_mode');
      const params = binds.params.map((v) => (typeof v === 'boolean' ? Number(v) : v)) as (
        | string
        | number
        | null
      )[];
      return Object.values(
        db
          .prepare(`SELECT (${sql}) AS ok FROM (SELECT 'org' AS org_id, 'test' AS mode) a`)
          .get(...params) ?? {},
      )[0];
    });
  expect(evaluate(row)).toEqual([1, 1, 1]);
  expect(evaluate({ ...row, profilePolicies: [] })).toEqual([0]);
  expect(evaluate({ ...row, profilePolicies: [{ ...pin, askAt: 'first_scan' } as never] })[1]).toBe(
    0,
  );
  db.exec("UPDATE profile_sharing_policies SET retired_at = 1 WHERE policy_id = 'p'");
  expect(evaluate(row)[2]).toBe(0);
  db.close();
});
