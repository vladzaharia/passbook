import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const POLICY_MIGRATION = '0609_profile_sharing_policies.sql';
const migration = readFileSync(`migrations/${POLICY_MIGRATION}`, 'utf8');
it('fences release by tenant, mode, selection and active immutable terms', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE orgs (id TEXT PRIMARY KEY); CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE template_versions (template_id TEXT, version TEXT, manifest TEXT);
    CREATE TABLE template_releases (template_id TEXT, version TEXT, org_id TEXT, mode TEXT);`);
  db.exec(
    "INSERT INTO orgs VALUES ('o'); INSERT INTO orgs VALUES ('other'); INSERT INTO users VALUES ('reviewer')",
  );
  db.exec(migration);
  const terms = JSON.stringify({
    policyId: 'p',
    version: 1,
    familyId: 'family',
    recipientId: 'r',
    purpose: 'day_pass_eligibility',
    use: 'once',
    action: 'check_in',
    allowedRequired: [false],
    allowedAskAt: ['when_added'],
  });
  db.prepare(
    `INSERT INTO profile_sharing_policies VALUES (?, 'test', 'p', 1, ?, 'reviewer', 1, NULL)`,
  ).run('o', terms);
  const policy = JSON.parse(terms);
  const insert = db.prepare(
    "INSERT INTO profile_sharing_policies VALUES ('o', 'test', ?, 1, ?, 'reviewer', 1, NULL)",
  );
  expect(() =>
    insert.run('new', JSON.stringify({ ...policy, policyId: 'new', familyId: 'new' })),
  ).toThrow(/family conflict/);
  expect(() =>
    insert.run('new', JSON.stringify({ ...policy, policyId: 'new', recipientId: 'other' })),
  ).toThrow(/family conflict/);
  const check = { policyId: 'p', policyVersion: 1, required: false, askAt: 'when_added' };
  const version = (id: string, checks: unknown) =>
    db
      .prepare('INSERT INTO template_versions VALUES (?, ?, ?)')
      .run('t', id, JSON.stringify({ scan: { profileChecks: checks } }));
  const release = (id: string, org = 'o', mode = 'test') =>
    db.prepare('INSERT INTO template_releases VALUES (?, ?, ?, ?)').run('t', id, org, mode);
  version('valid', [check]);
  expect(() => release('valid')).not.toThrow();
  expect(() => release('valid', 'other')).toThrow(/profile sharing policy unavailable/);
  expect(() => release('valid', 'o', 'live')).toThrow(/profile sharing policy unavailable/);
  version('duplicate', [check, check]);
  expect(() => release('duplicate')).toThrow(/profile sharing policy unavailable/);
  version('required', [{ ...check, required: true }]);
  expect(() => release('required')).toThrow(/profile sharing policy unavailable/);
  version('changed', [{ ...check, policyVersion: 2 }]);
  expect(() => release('changed')).toThrow(/profile sharing policy unavailable/);
  expect(() =>
    db.exec("UPDATE profile_sharing_policies SET terms_json = '{}' WHERE policy_id = 'p'"),
  ).toThrow(/immutable/);
  db.exec("UPDATE profile_sharing_policies SET retired_at = 2 WHERE policy_id = 'p'");
  expect(() => release('valid')).toThrow(/profile sharing policy unavailable/);
  expect(() =>
    db.exec("UPDATE profile_sharing_policies SET retired_at = NULL WHERE policy_id = 'p'"),
  ).toThrow(/immutable/);
  version('none', []);
  expect(() => release('none', 'o', 'live')).not.toThrow();
  db.close();
});
