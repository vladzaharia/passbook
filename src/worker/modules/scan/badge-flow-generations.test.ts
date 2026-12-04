import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { removePass, restorePass } from '../passes/remove.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const PIN = '482913';
const actor = { type: 'system', id: null } as const;

async function signedIn() {
  await f.policy('low');
  const p = await f.person(PIN);
  const d = await f.device();
  expect((await f.badge(d, p.read)).status).toBe(200);
  return { ...p, d };
}

describe('a badge binding is fenced on the pass generations it was made at', () => {
  it('stores the generations at bind', async () => {
    const { d, pass } = await signedIn();
    const row = await f.bound(d);
    expect(row.staff_badge_credential_generation).toBe(pass.credentialGeneration);
    expect(row.staff_badge_lifecycle_generation).toBe(pass.lifecycleGeneration);
  });

  it('ends on the next request after a remove and restore (lifecycle generation moves)', async () => {
    const { d, pass } = await signedIn();
    await removePass(jobCtxOf(f.kit), actor, pass.id, {}, null);
    await restorePass(jobCtxOf(f.kit), actor, pass.id, null);
    await f.session(d);
    expect(await f.bound(d)).toMatchObject({
      staff_id: null,
      staff_badge_lifecycle_generation: null,
    });
  });

  it('ends on the next request after a credential generation move', async () => {
    const { d, pass } = await signedIn();
    await run(
      f.db,
      `INSERT INTO pass_credential_transfers
       (id, pass_id, org_id, mode, state, source_generation, source_version, source_revision, source_row_version,
        source_lifecycle_generation, source_link_generation, requested_by_type, requested_at,
        target_holder_email, target_owner_user_id)
       SELECT ?, p.id, p.org_id, p.mode, 'pending', p.credential_generation, p.version, p.revision, p.row_version,
        p.lifecycle_generation, p.link_generation + 1, 'system', ?, p.holder_email, NULL FROM passes p WHERE p.id = ?`,
      [f.kit.fx.ids.id(), f.kit.clock.now(), pass.id],
    );
    await run(
      f.db,
      `UPDATE passes SET credential_generation = credential_generation + 1,
         link_generation = link_generation + 1, download_token = 'h1:gen-download' WHERE id = ?`,
      [pass.id],
    );
    await f.session(d);
    expect(await f.bound(d)).toMatchObject({
      staff_id: null,
      staff_badge_credential_generation: null,
    });
  });
});
