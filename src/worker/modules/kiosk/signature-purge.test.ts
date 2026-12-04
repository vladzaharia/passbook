import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { dailyPasses } from '../passes/jobs.ts';
import { deletePass } from '../passes/service.ts';
import { dailyGuestPasses } from '../retention/guest-passes.ts';
import { accessTemplate } from '../scan/access-test-fixtures.ts';
import { HOUR, kit, setupActionFixture } from '../scan/act-test-fixtures.ts';
import { insertSignedAcceptance } from './signature-test-fixtures.ts';

const DAY = 24 * HOUR;
const system = { type: 'system', id: null } as const;
let tpl: string;
beforeAll(async () => {
  await setupActionFixture();
  await ensureCredentialRefKeyset(kit.env.DB, kit.env);
  tpl = await accessTemplate();
});
const ctx = () => createJobContext(kit.env, 'sig-purge', { clock: kit.clock });

async function signed(passId: string) {
  const [agreement, version, id] = [kit.fx.ids.id(), kit.fx.ids.id(), kit.fx.ids.id()];
  const orgId = kit.org.id;
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 1, 1)",
    [agreement, orgId],
  );
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
    [version, agreement, orgId],
  );
  await insertSignedAcceptance(ctx(), {
    id,
    orgId,
    passId,
    versionId: version,
    acceptedAt: 5,
  });
  return id;
}
const object = async (id: string) => {
  const row = await first<{ signature_key: string | null }>(
    kit.env.DB,
    'SELECT signature_key FROM scan_agreement_acceptances WHERE id = ?',
    [id],
  );
  return row?.signature_key ? (await kit.env.BUCKET.head(row.signature_key)) !== null : false;
};
const acceptance = (id: string) =>
  first(kit.env.DB, 'SELECT 1 FROM scan_agreement_acceptances WHERE id = ?', [id]);

describe('signature objects on pass deletion', () => {
  it('a hard delete removes the object with the acceptance', async () => {
    const pass = await kit.scanPass(tpl, { plan: 'gold' });
    const id = await signed(pass.id);
    await deletePass(ctx(), system, pass.id, null);
    expect(await object(id)).toBe(true);
    kit.clock.advance(8 * DAY);
    await dailyPasses(ctx());
    expect(await acceptance(id)).toBeNull();
    expect(await object(id)).toBe(false);
  });

  it('the guest-pass expiry path removes it at the hard purge', async () => {
    const pass = await kit.scanPass(tpl, {
      plan: 'guest',
      validUntil: new Date(kit.clock.now()).toISOString(),
    });
    const id = await signed(pass.id);
    kit.clock.advance(90 * DAY + HOUR);
    await dailyGuestPasses(ctx());
    expect(await object(id)).toBe(true);
    kit.clock.advance(8 * DAY);
    await dailyPasses(ctx());
    expect(await acceptance(id)).toBeNull();
    expect(await object(id)).toBe(false);
  });
});
