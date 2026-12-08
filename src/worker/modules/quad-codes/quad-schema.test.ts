import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makePass, makeTemplate } from '../../../../test/helpers/factories.ts';
import { run } from '../../platform/db.ts';
import { ruleKit } from '../message-rules/test-kit.ts';

type Kit = Awaited<ReturnType<typeof ruleKit>>;
let kit: Kit;
let passA: string;
let passB: string;
let otherOrgPass: string;
let seq = 0;

const insert = (
  over: Partial<{
    source: string;
    passId: string;
    printId: string | null;
    orgId: string;
    mode: string;
  }> = {},
) => {
  const id = `qs-${++seq}`;
  return run(
    kit.env.DB,
    `INSERT INTO pass_quad_codes (id, org_id, mode, source, pass_id, print_id, quad_ref, key_version, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    [
      id,
      over.orgId ?? kit.org.id,
      over.mode ?? 'live',
      over.source ?? 'guest',
      over.passId ?? passA,
      over.printId ?? null,
      `ref-${id}`,
    ],
  ).then(() => id);
};

beforeAll(async () => {
  kit = await ruleKit();
  passA = (await kit.datedPass({}, 'a@example.com')).id;
  passB = (await kit.datedPass({}, 'b@example.com')).id;
  const otherOrg = await makeOrg(kit.fx);
  const tpl = makeTemplate({ id: kit.fx.ids.id(), orgId: otherOrg.id });
  otherOrgPass = (await makePass(kit.fx, { orgId: otherOrg.id, template: tpl.resolved })).id;
}, 30_000);

describe('pass_quad_codes table rules', () => {
  it('a print row needs a print id, and only a print row may have one', async () => {
    await expect(insert({ source: 'print', printId: null })).rejects.toThrow(/CHECK/);
    await expect(insert({ source: 'guest', printId: 'p-1' })).rejects.toThrow(/CHECK/);
  });

  it('refuses to move a row to a pass of another org', async () => {
    const id = await insert({ source: 'guest', passId: passA });
    await expect(
      run(kit.env.DB, 'UPDATE pass_quad_codes SET pass_id = ? WHERE id = ?', [otherOrgPass, id]),
    ).rejects.toThrow(/quad_code_pass_org/);
    await expect(
      run(kit.env.DB, 'UPDATE pass_quad_codes SET pass_id = ? WHERE id = ?', ['no-such-pass', id]),
    ).rejects.toThrow(/quad_code_pass_org/);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET pass_id = ? WHERE id = ?', [passB, id]);
  });

  it('keeps retired_at once it is set, and still lets a live row retire', async () => {
    const passC = (await kit.datedPass({}, 'c@example.com')).id;
    const id = await insert({ source: 'guest', passId: passC });
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = 5 WHERE id = ?', [id]);
    await expect(
      run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = NULL WHERE id = ?', [id]),
    ).rejects.toThrow(/stays retired/);
    await expect(
      run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = 9 WHERE id = ?', [id]),
    ).rejects.toThrow(/stays retired/);
    await run(kit.env.DB, 'UPDATE pass_quad_codes SET retired_at = 5 WHERE id = ?', [id]);
  });
});
