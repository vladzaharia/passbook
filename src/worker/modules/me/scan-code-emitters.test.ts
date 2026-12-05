import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { makeUser } from '../../../../test/helpers/index.ts';
import { run } from '../../platform/db.ts';
import { type Kit, withoutTriggers } from '../passes/pass-test-fixtures.ts';
import { startRolling } from '../passes/rolling-test-fixtures.ts';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { AT_REST_STATES, codeToolsOf, setupCodeKit } from '../passes/scan-code-test-fixtures.ts';
import { getMyPass, listMyPasses } from './service.ts';

let kit: Kit;
let make: Awaited<ReturnType<typeof setupCodeKit>>['make'];
let tools: ReturnType<typeof codeToolsOf>;
beforeAll(async () => {
  ({ kit, make } = await setupCodeKit({ inField: true }));
  tools = codeToolsOf(kit);
});
afterEach(() => setAtRest());

const own = (id: string, userId: string) =>
  withoutTriggers(kit.env.DB, ['pass_credential_transfer_required'], async () => {
    await run(kit.env.DB, 'UPDATE passes SET owner_user_id = ? WHERE id = ?', [userId, id]);
  });

describe.each(AT_REST_STATES)('the holder pass, $name', ({ column, redact }) => {
  const owned = async () => {
    setAtRest({ column, redact });
    const user = await makeUser(kit.fx);
    const { id } = await make();
    await own(id, user.id);
    return { id, userId: user.id, code: await tools.realCode(id) };
  };

  it('shows the code on the pass and in the list, never the placeholder', async () => {
    const { id, userId, code } = await owned();
    const stored = await tools.storedJson(id);
    expect(stored.includes(SCAN_CODE_SENTINEL)).toBe(redact);
    const one = JSON.stringify((await getMyPass(kit.ctx, userId, id)).passJson);
    expect(one).toContain(`Code ${code}`);
    expect(one).not.toContain(SCAN_CODE_SENTINEL);
    const listed = JSON.stringify(await listMyPasses(kit.ctx, userId, { limit: 50 }));
    expect(listed).toContain(`Code ${code}`);
    expect(listed).not.toContain(SCAN_CODE_SENTINEL);
  });

  it('shows a rolling pass no static code and no placeholder', async () => {
    const { id, userId, code } = await owned();
    await startRolling(kit, await tools.passOf(id));
    const out = JSON.stringify((await getMyPass(kit.ctx, userId, id)).passJson);
    expect(out).not.toContain(code);
    expect(out).not.toContain(SCAN_CODE_SENTINEL);
    expect(out).toContain('Alex Morgan');
  });
});

describe('a null column with the placeholder stored', () => {
  it('answers SCAN_CODE_SEAL_MISSING, never the placeholder', async () => {
    setAtRest({ column: true, redact: true });
    const user = await makeUser(kit.fx);
    const { id } = await make();
    await own(id, user.id);
    await tools.setColumn(id, null);
    await expect(getMyPass(kit.ctx, user.id, id)).rejects.toMatchObject({
      code: 'SCAN_CODE_SEAL_MISSING',
      status: 503,
    });
  });
});
