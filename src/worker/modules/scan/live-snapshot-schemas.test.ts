import { beforeAll, describe, expect, it } from 'vitest';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { kit } from './act-test-fixtures.ts';
import { scannerActor } from './actor.ts';
import { setupActionFixture } from './help-raise-test-fixtures.ts';
import { liveAttachment } from './live.ts';
import { sealLiveAttachment } from './live-attachment.ts';
import { scannerSnapshot } from './live-snapshot-schemas.ts';
import { getScanner } from './repo-device.ts';
import { proofedScanActor } from './test-kit.ts';

beforeAll(setupActionFixture);

describe('scannerSnapshot', () => {
  it('accepts every field of a ScannerRow the repo mapper builds', async () => {
    const source = await kit.scanner({ templateIds: [] });
    const row = await getScanner(kit.env.DB, source.id);
    expect(row).not.toBeNull();
    const parsed = scannerSnapshot.safeParse({ ...row, csrfSecret: null });
    expect(parsed.error?.issues).toBeUndefined();
  });

  it('seals a scanner row with every nullable column set', async () => {
    await ensureCredentialRefKeyset(kit.env.DB, kit.env);
    const source = await kit.scanner({ templateIds: [] });
    const staff = await kit.staff('door');
    const event = await kit.event({});
    const t = 1_700_000_000_000;
    await kit.env.DB.prepare(
      `UPDATE scanners SET event_id = ?, revoked_at = ?, expires_at = ?, last_seen_at = ?, contact_at = ?, contact_prev_at = ?,
         online_since = ?, staff_id = ?, staff_since = ?, staff_seen_at = ?, staff_confirmed_at = ?,
         staff_until = ?, ownership = 'personal', personal_staff_id = ?, sign_in_ceiling = 'desk',
         staff_via = 'rolling+personal', staff_factor = 'rolling', staff_pin_kind = 'personal', staff_level = 'medium', staff_step_level = 'high', staff_step_seen_at = ?,
         staff_badge_credential_generation = 1, staff_badge_lifecycle_generation = 1
       WHERE id = ?`,
    )

      .bind(
        event.id,
        t + 10,
        t + 9,
        t + 1,
        t + 2,
        t + 3,
        t + 4,
        staff.id,
        t + 5,
        t + 6,
        t + 7,
        t + 8,
        staff.id,
        t + 9,
        source.id,
      )
      .run();
    const row = await getScanner(kit.env.DB, source.id);
    if (!row) throw new Error('Missing scanner.');
    // staffBadgeId is a link id: a link row needs a pass, and the schema is the shared IdSchema.
    const unset = Object.entries(row)
      .filter(([k, v]) => v === null && k !== 'csrfSecret' && k !== 'staffBadgeId')
      .map(([k]) => k);
    expect(unset).toEqual([]);
    const actor = scannerActor(kit.ctx, row, row.mode, 'cookie', { event: null, templateIds: [] });
    const attachment = liveAttachment(kit.ctx, await proofedScanActor(kit.ctx, actor), 'device');
    expect(await sealLiveAttachment(kit.env, attachment)).toEqual(expect.any(String));
  });
});
