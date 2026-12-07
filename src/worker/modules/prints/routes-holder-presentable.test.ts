import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { fakeAuth, linkToken } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { run } from '../../platform/db.ts';
import { type Kit, setupKit } from '../passes/pass-test-fixtures.ts';
import { type ClaimKit, claimKit } from './print-claims-test-fixtures.ts';

const ORIGIN = 'https://wallet.test';
let kit: Kit;
let ck: ClaimKit;
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  kit = await setupKit();
  ck = await claimKit();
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

const endOn = (db: Kit['env']['DB'], name: string, id: string) =>
  name === 'removed'
    ? run(db, 'UPDATE passes SET removed_at = 1 WHERE id = ?', [id])
    : run(
        db,
        'UPDATE pass_versions SET pass_json = json_patch(COALESCE(pass_json, ?), ?) WHERE pass_id = ?',
        [
          '{}',
          JSON.stringify(
            name === 'voided' ? { voided: true } : { expirationDate: '2000-01-01T00:00:00Z' },
          ),
          id,
        ],
      );
const post = (path: string) =>
  ck.app.request(`${ORIGIN}${path}`, { method: 'POST', headers: { origin: ORIGIN } }, ck.kit.env);

describe.each(ends)('holder print writes on a pass that is %s', (_name) => {
  it('refuses mint, reprint and drawn, and still lets a print be voided', async () => {
    const tpl = await ck.kit.scanTemplate(
      `Holder ${_name}`,
      { actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }] },
      { paper: { schema: 1, size: 'cr80', barcode: 'qr' } },
    );
    const pass = await ck.kit.scanPass(tpl, {});
    await ck.admin('PUT', `/passes/${pass.id}/channels`, { channels: { paper: 'on' } });
    const base = `/p/${await linkToken(ck.kit.env, pass)}/print`;
    const minted = await post(base);
    expect(minted.status).toBe(200);
    expect(((await minted.json()) as { code?: string }).code).toBeTruthy();
    const reprinted = await post(`${base}/reprint`);
    expect(reprinted.status).toBe(200);
    expect(((await reprinted.json()) as { code?: string }).code).toBeTruthy();
    const drawn = await post(`${base}/drawn`);
    expect(drawn.status).toBe(200);
    await endOn(ck.kit.env.DB, _name, pass.id);
    for (const path of ['', '/reprint', '/drawn'])
      await expectProblem(await post(`${base}${path}`), 404, 'PASS_NOT_FOUND');
    const voided = await post(`${base}/void`);
    // A removed pass's link no longer has an actor (an older rule), so its void ends there, not at the page rule.
    if (_name === 'removed') return expectProblem(voided, 403, 'ACTOR_CHANGED');
    expect(voided.status).toBe(200);
    expect(((await voided.json()) as { status?: string }).status).toBe('voided');
  });
});
