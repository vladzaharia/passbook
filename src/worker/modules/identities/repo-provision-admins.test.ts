import { beforeAll, describe, expect, it } from 'vitest';
import { fixtures, makeEnv, makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { recordDrift } from '../idp/repo-drift.ts';
import { platformAdminEmails } from './repo-provision.ts';

let env: AppEnv;
let f: ReturnType<typeof fixtures>;
beforeAll(async () => {
  env = await makeEnv();
  f = fixtures(env);
});

const admin = async (id: string) => {
  const u = await makeUser(f, { id });
  await run(env.DB, 'UPDATE users SET last_roles = \'["admin"]\' WHERE id = ?', [u.id]);
  return u;
};
const drift = (userId: string, n: number) =>
  recordDrift(env.DB, {
    id: `d-${n}`,
    runId: 'run-1',
    userId,
    subject: `sub-${n}`,
    target: 'console',
    kind: 'admin_changed',
    now: 1,
  });

describe('platformAdminEmails', () => {
  it('leaves out an admin with open drift, keeps the rest', async () => {
    const a = await admin('adm-a');
    const b = await admin('adm-b');
    await drift(b.id, 1);
    expect(await platformAdminEmails(env.DB)).toEqual([a.primaryEmail]);
  });

  it('falls back to every admin when drift would leave no one', async () => {
    const a = await admin('adm-a');
    const b = await admin('adm-b');
    await drift(a.id, 2);
    await drift(b.id, 3);
    expect(await platformAdminEmails(env.DB)).toEqual([a.primaryEmail, b.primaryEmail].sort());
  });
});
