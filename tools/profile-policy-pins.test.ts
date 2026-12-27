import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

const PASS_POLICY_MIGRATION = '0615_pass_profile_policies.sql';

it('keeps each request on its exact pass, policy and beneficiary generation', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON; CREATE TABLE orgs (id TEXT PRIMARY KEY); CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE passes (id TEXT PRIMARY KEY, org_id TEXT NOT NULL, mode TEXT NOT NULL, UNIQUE(org_id, mode, id));
    CREATE TABLE template_versions (template_id TEXT, version TEXT, manifest TEXT);
    CREATE TABLE template_releases (id TEXT PRIMARY KEY, template_id TEXT, version TEXT, org_id TEXT, mode TEXT);
    CREATE TABLE profile_relationships (id TEXT PRIMARY KEY, org_id TEXT, mode TEXT, pass_id TEXT, relationship_generation INTEGER,
      UNIQUE(org_id, mode, pass_id, id, relationship_generation));
    INSERT INTO orgs VALUES ('o'), ('other'); INSERT INTO passes VALUES ('pass', 'o', 'test'), ('pass2', 'o', 'test');
    INSERT INTO template_versions VALUES ('t', 'v', '{}');
    INSERT INTO template_releases VALUES ('release', 't', 'v', 'o', 'test');
    INSERT INTO profile_relationships VALUES ('rel', 'o', 'test', 'pass', 1);`);
  const registryMigration = readdirSync('migrations').find((name) =>
    name.endsWith('_profile_sharing_policies.sql'),
  );
  if (!registryMigration) throw new Error('Missing profile policy registry migration');
  db.exec(readFileSync(`migrations/${registryMigration}`, 'utf8'));
  db.exec(readFileSync(`migrations/${PASS_POLICY_MIGRATION}`, 'utf8'));
  const terms = JSON.stringify({
    policyId: 'p',
    version: 1,
    familyId: 'f',
    recipientId: 'r',
    purpose: 'day_pass_eligibility',
    use: 'once',
    action: 'check_in',
    allowedRequired: [false],
    allowedAskAt: ['first_scan'],
  });
  db.prepare(
    "INSERT INTO profile_sharing_policies VALUES ('o', 'test', 'p', 1, ?, 'reviewer', 1, NULL)",
  ).run(terms);
  const pin = db.prepare(
    "INSERT INTO pass_profile_policies (id, org_id, mode, pass_id, release_id, policy_id, policy_version, family_id, action, required, ask_at, terms_json, created_at) VALUES (?, ?, 'test', ?, 'release', 'p', 1, 'f', 'check_in', 0, 'first_scan', ?, 1)",
  );
  pin.run('pin', 'o', 'pass', terms);
  expect(() => pin.run('other-pin', 'other', 'pass', terms)).toThrow();
  expect(() => pin.run('duplicate', 'o', 'pass', terms)).toThrow();
  expect(
    db.prepare("SELECT epoch FROM pass_profile_policy_epochs WHERE pass_id = 'pass'").get(),
  ).toEqual({ epoch: 1 });
  expect(() => db.exec("DELETE FROM pass_profile_policies WHERE id = 'pin'")).toThrow(
    /cannot be deleted/,
  );
  expect(() =>
    db.exec("UPDATE pass_profile_policies SET ask_at = 'when_added' WHERE id = 'pin'"),
  ).toThrow(/immutable/);
  const request = db.prepare(
    "INSERT INTO profile_requests VALUES (?, 'o', 'test', ?, 'pin', 'rel', ?, 'upcoming', 1, 1)",
  );
  request.run('req', 'pass', 1);
  expect(() => request.run('again', 'pass', 1)).toThrow();
  expect(() => request.run('wrong-pass', 'pass2', 1)).toThrow();
  expect(() => request.run('wrong-generation', 'pass', 2)).toThrow();
  expect(() =>
    db.exec("UPDATE pass_profile_policy_epochs SET epoch = 0 WHERE pass_id = 'pass'"),
  ).toThrow(/invalid profile policy epoch/);
  db.exec("DELETE FROM passes WHERE id = 'pass'");
  expect(
    db.prepare("SELECT count(*) AS n FROM pass_profile_policies WHERE pass_id = 'pass'").get(),
  ).toEqual({ n: 0 });
  db.close();
});
