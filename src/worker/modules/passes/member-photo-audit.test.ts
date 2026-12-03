import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { type ImportHarness, setupImportHarness } from './import-test-fixtures.ts';
import { encoded, png } from './member-photo-test-fixtures.ts';
import type { MemberPhotoRow } from './repo-member-photo.ts';
import { replaceMemberPhotoGranted } from './repo-member-photo-grant.ts';
import { getPass } from './repo-read-pass.ts';

let h: ImportHarness;
beforeAll(async () => {
  h = await setupImportHarness();
});

const auditRows = (passId: string) =>
  first<{ n: number }>(
    h.kit.env.DB,
    "SELECT count(*) AS n FROM audit_log WHERE target_id = ? AND action = 'pass.photo.put'",
    [passId],
  );

describe('member photo audit', () => {
  it('writes no audit row when the photo write matches nothing', async () => {
    const { kit } = h;
    const pass = (await getPass(kit.env.DB, (await kit.pass()).id)) as NonNullable<
      Awaited<ReturnType<typeof getPass>>
    >;
    const next: MemberPhotoRow = {
      pass_id: pass.id,
      org_id: pass.orgId,
      r2_key: 'member-photos/none',
      sha1: 'x',
      size: png.length,
      crc32: 0,
      include_in_pass: 0,
      version: 'never-written',
      updated_at: kit.clock.now(),
    } as MemberPhotoRow;
    expect(encoded.length).toBeGreaterThan(0);
    const before = (await auditRows(pass.id))?.n;
    // No photo exists, so an update from a named previous version has nothing to match.
    const result = await replaceMemberPhotoGranted(kit.ctx, next, 'missing-version', {
      pass,
      imageGeneration: pass.imageGeneration,
      authority: h.keyAuthority,
      audit: {
        orgId: pass.orgId,
        actorType: 'api_key',
        actorId: h.keyId,
        action: 'pass.photo.put',
        targetType: 'pass',
        targetId: pass.id,
      },
    });
    expect(result.saved).toBe(false);
    expect((await auditRows(pass.id))?.n).toBe(before);
  });
});
