import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { all } from '../../platform/db.ts';
import { createIncomingPass } from '../connections/record-issuance.ts';
import type { ConnectionRow } from '../connections/repo.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { isHolderSuppressed } from '../holders/repo-suppressions.ts';
import { setupTenantTestAuth, type TenantTestAuth } from '../passes/tenant-test-fixtures.ts';
import { ACCESS, accessTemplate } from '../scan/access-test-fixtures.ts';
import { kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { ORIGIN } from '../scan/test-kit.ts';
import { runErase } from './jobs.ts';

let fake: TenantTestAuth;
let tpl: string;
const env = () => jobCtxOf(kit).env;
const q = () => `orgId=${kit.org.id}`;
const email = (n: string) => `${n}-${kit.org.id.slice(-6)}@example.test`;

beforeAll(async () => {
  await setupActionFixture();
  tpl = await accessTemplate(ACCESS);
  fake = await setupTenantTestAuth(kit);
});

async function erase(who: string): Promise<void> {
  const app = createApp({ stores: fake.stores, clock: kit.clock });
  const send = (path: string, body: unknown) =>
    app.request(
      `${ORIGIN}/api/v1${path}`,
      {
        method: 'POST',
        headers: { ...fake.admin(), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      },
      kit.env,
    );
  await kit.scanPass(tpl, { plan: 'guest' }, { holderEmail: who });
  const made = (await (
    await send(`/data-requests?${q()}`, {
      kind: 'erasure',
      contactEmail: who,
      verifiedBy: 'in_person',
    })
  ).json()) as { id: string; rowVersion: number };
  await send(`/data-requests/${made.id}/approve?${q()}`, { rowVersion: made.rowVersion });
  await runErase(jobCtxOf(kit), made.id);
}

describe('re-issue suppression', () => {
  it('blocks an erased holder from a connection sync and keeps the address out of the table', async () => {
    const who = email('gone');
    expect(await isHolderSuppressed(env(), kit.org.id, who)).toBe(false);
    await erase(who);
    expect(await isHolderSuppressed(env(), kit.org.id, who)).toBe(true);
    expect(await isHolderSuppressed(env(), kit.org.id, who.replace('@', '+x@'))).toBe(true);
    expect(await isHolderSuppressed(env(), kit.org.id, email('other'))).toBe(false);
    const rows = await all<Record<string, unknown>>(
      kit.env.DB,
      'SELECT * FROM holder_suppressions WHERE org_id = ?',
      [kit.org.id],
    );
    expect(JSON.stringify(rows)).not.toContain('example.test');
    const conn = {
      orgId: kit.org.id,
      id: 'conn-x',
      autoCreate: true,
      autoEmail: false,
      defaultTemplateId: tpl,
    } as unknown as ConnectionRow;
    const applied = await createIncomingPass(
      jobCtxOf(kit),
      conn,
      'ref-1',
      {} as never,
      {},
      who,
      {} as never,
      kit.env.DB,
      async () => false,
    );
    expect(applied.outcome).toBe('unlinked');
  });
});
