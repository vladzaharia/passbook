import { run } from '../../platform/db.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { insertSignedAcceptance } from '../kiosk/signature-test-fixtures.ts';
import type { Samsung } from './rotation-test-fixtures.ts';

/** A signed agreement acceptance sealed under the first KEK: ciphertext in R2, the wrapped key in the row. */
export async function seedSignature(t: Samsung): Promise<string> {
  const { kit } = t;
  const [agreement, version, id] = [kit.ctx.ids.id(), kit.ctx.ids.id(), kit.ctx.ids.id()];
  const org = kit.org.id;
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreements (id, org_id, mode, kind, title, created_at, updated_at) VALUES (?, ?, 'live', 'waiver', 'W', 1, 1)",
    [agreement, org],
  );
  await run(
    kit.env.DB,
    "INSERT INTO scan_agreement_versions (id, agreement_id, org_id, mode, version, title, body, created_at, published_at) VALUES (?, ?, ?, 'live', 1, 'W', 'b', 1, 1)",
    [version, agreement, org],
  );
  await insertSignedAcceptance(createJobContext(kit.env, 'rotation', { clock: kit.clock }), {
    id,
    orgId: org,
    passId: t.pass.id,
    versionId: version,
    acceptedAt: 5,
  });
  return id;
}
