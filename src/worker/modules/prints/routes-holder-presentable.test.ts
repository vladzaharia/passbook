import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, linkToken } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';

const ORIGIN = 'https://wallet.test';
let kit: Kit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  app = createApp({ stores: fakeAuth(ORIGIN).stores, clock: kit.clock });
});

const get = (path: string) => app.request(`${ORIGIN}${path}`, {}, kit.env);
const patchJson = (passId: string, patch: Record<string, unknown>) =>
  run(
    kit.env.DB,
    'UPDATE pass_versions SET pass_json = json_patch(COALESCE(pass_json, ?), ?) WHERE pass_id = ?',
    ['{}', JSON.stringify(patch), passId],
  );

const ends: [string, (id: string) => Promise<unknown>][] = [
  ['voided', (id) => patchJson(id, { voided: true })],
  ['past its expiration date', (id) => patchJson(id, { expirationDate: '2000-01-01T00:00:00Z' })],
  ['removed', (id) => run(kit.env.DB, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [id])],
];

describe.each(ends)('the holder print of a pass that is %s', (_name, end) => {
  it('answers not-found on the page and the pdf', async () => {
    const pass = await kit.pass();
    const base = `/p/${await linkToken(kit.env, pass)}/print`;
    // An active pass reaches the print: the page renders and the pdf has no print yet.
    expect((await get(base)).status).toBe(200);
    await expectProblem(await get(`${base}/pdf`), 404, 'PRINT_NOT_FOUND');
    await end(pass.id);
    expect((await get(base)).status).toBe(404);
    await expectProblem(await get(`${base}/pdf`), 404, 'PASS_NOT_FOUND');
  });
});
