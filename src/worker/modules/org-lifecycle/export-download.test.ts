import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { runOrgExport } from '../../workflows/org-export.ts';
import { type RetentionKit, retentionKit } from '../retention/retention-test-fixtures.ts';
import { requestExport } from './export-start.ts';
import { fakeStep, populateOrg } from './lifecycle-test-fixtures.ts';
import { exportLink, openExport } from './service.ts';

const actor = { type: 'system' as const, id: null };
let rk: RetentionKit;
let kit: RetentionKit['kit'];
beforeAll(async () => {
  rk = await retentionKit();
  kit = rk.kit;
  (kit.env as { ORG_EXPORT: unknown }).ORG_EXPORT = {
    async create(o: { id: string }) {
      return { id: o.id };
    },
  };
}, 30_000);

const platform = async () => ({ kind: 'platform' as const, ...(await rk.platform()) });

async function readyLink(slug: string) {
  const org = await populateOrg(rk, slug);
  const row = await requestExport(kit.ctx, actor, org.orgId, await platform());
  await runOrgExport(
    kit.env,
    { orgId: org.orgId, exportId: row.id },
    fakeStep(),
    undefined,
    kit.clock,
  );
  const { url, expiresAt } = await exportLink(kit.ctx, actor, org.orgId, row.id, await platform());
  return { org, id: row.id, exp: expiresAt, sig: new URL(url).searchParams.get('sig') ?? '' };
}
const downloads = (orgId: string) =>
  all(kit.env.DB, "SELECT 1 FROM audit_log WHERE action = 'org.export_download' AND org_id = ?", [
    orgId,
  ]);
const linkUsed = async (id: string) =>
  (
    await first<{ link_used_at: number | null }>(
      kit.env.DB,
      'SELECT link_used_at FROM org_exports WHERE id = ?',
      [id],
    )
  )?.link_used_at;

describe('export download', () => {
  it('a missing object does not consume the link, and the download works once it is back', async () => {
    const l = await readyLink('dl-missing');
    const key = (
      await first<{ r2_key: string }>(kit.env.DB, 'SELECT r2_key FROM org_exports WHERE id = ?', [
        l.id,
      ])
    )?.r2_key as string;
    const object = await kit.env.BUCKET.get(key);
    const bytes = await object?.arrayBuffer();
    await kit.env.BUCKET.delete(key);
    await expect(openExport(kit.ctx, l.id, l.exp, l.sig)).rejects.toMatchObject({
      code: 'EXPORT_NOT_FOUND',
    });
    expect(await linkUsed(l.id)).toBeNull();
    expect(await downloads(l.org.orgId)).toHaveLength(0);
    await kit.env.BUCKET.put(key, bytes as ArrayBuffer);
    await openExport(kit.ctx, l.id, l.exp, l.sig);
    expect(await downloads(l.org.orgId)).toHaveLength(1);
  });

  it('refuses the download, with the link unspent, when its audit row cannot be written', async () => {
    const l = await readyLink('dl-audit');
    await run(
      kit.env.DB,
      `CREATE TRIGGER test_block_export_audit BEFORE INSERT ON audit_log WHEN NEW.action = 'org.export_download'
       BEGIN SELECT RAISE(ABORT, 'audit down'); END`,
    );
    try {
      await expect(openExport(kit.ctx, l.id, l.exp, l.sig)).rejects.toMatchObject({
        code: 'ORG_EXPORT_AUDIT_FAILED',
      });
      expect(await linkUsed(l.id)).toBeNull();
    } finally {
      await run(kit.env.DB, 'DROP TRIGGER test_block_export_audit');
    }
    await openExport(kit.ctx, l.id, l.exp, l.sig);
    expect(await downloads(l.org.orgId)).toHaveLength(1);
    expect(await linkUsed(l.id)).not.toBeNull();
  });
});
