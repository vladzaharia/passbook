import { describe, expect, it } from 'vitest';
import { makeUser } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { getHolderPass } from '../holders/repo.ts';
import { startCredentialTransfer } from './credential-transfer.ts';
import { setupKit } from './pass-test-fixtures.ts';
import { softDeletePass } from './repo-pass-trusted.ts';
import { getPass } from './repo-read-pass.ts';

describe('pass owner generation', () => {
  it('rejects manual changes and ignores no-ops on unowned stock', async () => {
    const kit = await setupKit();
    const pass = await kit.pass();
    const db = kit.env.DB;
    expect(pass.ownerGeneration).toBe(1);
    await run(
      db,
      'UPDATE passes SET holder_email = holder_email, owner_user_id = NULL WHERE id = ?',
      [pass.id],
    );
    for (const generation of [0, 2, 3, 1.5]) {
      await expect(
        run(db, 'UPDATE passes SET owner_generation = ? WHERE id = ?', [generation, pass.id]),
      ).rejects.toThrow('epoch_monotonic');
    }
    expect((await getPass(db, pass.id))?.ownerGeneration).toBe(1);
  });

  it('keeps the owner generation through code replacement and advances it on close', async () => {
    const kit = await setupKit();
    const user = await makeUser(kit.fx);
    const pass = await kit.pass({ holderEmail: user.primaryEmail });
    const db = kit.env.DB;
    const expected = await getHolderPass(db, pass.id, null);
    if (!expected) throw new Error('Missing holder');
    const result = await startCredentialTransfer(
      jobCtxOf(kit),
      { type: 'system', id: null },
      pass.id,
      { holderEmail: user.primaryEmail, ownerUserId: user.id },
      null,
      { kind: 'tenant-holder', expected },
    );
    expect(result.state).toBe('completed');
    const rotated = await getPass(db, pass.id);
    if (!rotated) throw new Error('Missing rotated pass');
    expect(rotated).toMatchObject({
      ownerGeneration: 1,
      credentialGeneration: pass.credentialGeneration + 1,
      ownerUserId: user.id,
    });
    expect(await softDeletePass(db, rotated, kit.clock.now())).toBe(true);
    expect(
      await first(db, 'SELECT owner_generation, owner_user_id FROM passes WHERE id = ?', [pass.id]),
    ).toEqual({ owner_generation: 2, owner_user_id: null });
    await expect(
      run(db, 'UPDATE passes SET owner_generation = 1 WHERE id = ?', [pass.id]),
    ).rejects.toThrow('epoch_monotonic');
    expect(
      await first(db, 'SELECT 1 FROM pass_owner_generation_marks WHERE pass_id = ?', [pass.id]),
    ).toBeNull();
  });
});
