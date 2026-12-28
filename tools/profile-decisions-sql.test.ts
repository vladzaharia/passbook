import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';

it('binds a decision and its fields to one request and a suppression to one family', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE profile_requests (org_id TEXT, mode TEXT, pass_id TEXT, id TEXT);
    CREATE TABLE credential_subjects (org_id TEXT, mode TEXT, id TEXT, UNIQUE(org_id,mode,id));
    CREATE TABLE profile_sharing_families (org_id TEXT, mode TEXT, family_id TEXT, recipient_id TEXT, action TEXT);
    INSERT INTO users VALUES ('u');
    INSERT INTO profile_requests VALUES ('o','test','p','r'), ('o','test','other','r2');
    INSERT INTO credential_subjects VALUES ('o','test','s');
    INSERT INTO profile_sharing_families VALUES ('o','test','f','recipient','check_in');`);
  db.exec(readFileSync('migrations/0618_profile_decisions.sql', 'utf8'));
  db.exec(`INSERT INTO profile_checks VALUES ('c','o','test','s','f','recipient','check_in',1,0,1,1);
    INSERT INTO profile_decisions VALUES ('d','o','test','p','r','u','accept','notice','body','key',1,1,1);
    INSERT INTO profile_grant_fields VALUES ('g','o','test','p','r','d','city','v','self');`);
  expect(() =>
    db.exec("UPDATE profile_checks SET suppressed=0, required_lock=1, revision=2 WHERE id='c'"),
  ).toThrow();
  expect(() =>
    db.exec(
      "INSERT INTO profile_checks VALUES ('bad','o','test','s','f','wrong','check_in',1,0,1,1)",
    ),
  ).toThrow();
  expect(() =>
    db.exec(
      "INSERT INTO profile_grant_fields VALUES ('bad','o','test','other','r2','d','email','v','self')",
    ),
  ).toThrow();
  expect(() =>
    db.exec(
      "INSERT INTO profile_decisions VALUES ('d2','o','test','p','r','u','decline','notice','other','key',1,1,1)",
    ),
  ).toThrow();
  expect(() =>
    db.exec(
      "INSERT INTO profile_decisions VALUES ('d3','o','live','p','r','u','accept','notice','body','key',1,1,1)",
    ),
  ).toThrow();
  db.close();
});
