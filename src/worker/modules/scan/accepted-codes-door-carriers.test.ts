import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import { run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import { mergeAcceptedLayers } from './accepted.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { key } from './test-kit.ts';

beforeAll(setupActionFixture);
afterEach(() => kit.clock.set(TEST_NOW));

const CHECK_IN = { id: 'check_in', label: 'Check in', kind: 'check_in' } as const;
const STALE_MS = 40 * 600_000;

async function door(set?: AcceptedCodeKind[]) {
  const tpl = await kit.scanTemplate('Carriers', { actions: [CHECK_IN] });
  const scanner = await kit.scanner({
    templateIds: [tpl],
    ...(set ? { settings: { checkIn: { acceptedCodes: set } } } : {}),
  });
  return { tpl, headers: scanner.headers };
}

const resolve = (headers: Record<string, string>, code: string) =>
  kit.post(headers, '/resolve', {
    idempotencyKey: key(),
    input: { code, method: 'camera' },
    clientTs: kit.clock.now(),
  });

describe('a LiveCode is judged as one in every carrier', () => {
  it('refuses an expired portal-channel code', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const stale = await seeded.code('W', kit.clock.now() - STALE_MS);
    const o = await out(await act(headers, { code: stale, method: 'camera' }));
    expect(o).toMatchObject({ kind: 'refused', reason: 'code_expired' });
    expect(JSON.stringify(o)).not.toContain(pass.id);
  });

  it('refuses an expired embedded code', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const stale = await seeded.code('G', kit.clock.now() - STALE_MS);
    const o = await out(
      await act(headers, { code: `https://wallet.example/x?c=${stale}`, method: 'camera' }),
    );
    expect(o).toMatchObject({ kind: 'refused', reason: 'code_expired' });
  });

  it('holds a fresh portal-channel code to the accepted set', async () => {
    const { tpl, headers } = await door(['print']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const o = await out(await act(headers, { code: await seeded.code('W'), method: 'camera' }));
    expect(o).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
  });
});

describe('the preview verifies a LiveCode like the door', () => {
  it('resolves a fresh LiveCode and refuses an expired one', async () => {
    const { tpl, headers } = await door(['live']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    expect(await out(await resolve(headers, await seeded.code('G')))).toMatchObject({
      kind: 'ready',
    });
    expect(
      await out(await resolve(headers, await seeded.code('G', kit.clock.now() - STALE_MS))),
    ).toMatchObject({ kind: 'refused', reason: 'code_expired' });
  });
});

describe('a refusal by the set is final', () => {
  it('is not let through by an override', async () => {
    const { tpl, headers } = await door(['print']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const input = { code: await seeded.code('G'), method: 'camera' };
    const first = await out(await act(headers, input));
    expect(first).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
    expect(first.overridable).not.toBe(true);
    const again = await kit.post(headers, '/actions', {
      idempotencyKey: key(),
      input,
      clientTs: kit.clock.now(),
      actionId: 'check_in',
      overrideOf: first.scanId,
    });
    const body = (await again.json()) as { kind?: string };
    expect(body.kind).not.toBe('ok');
  });

  it('refuses at a Lobby device too', async () => {
    const tpl = await kit.scanTemplate('Lobby carriers', { actions: [CHECK_IN] });
    const k = await pairKiosk(
      kit,
      tpl,
      { entries: { pass: true, findMe: true, code: true, walkIn: false, leaving: true } },
      { settings: { checkIn: { acceptedCodes: ['print'] } } },
    );
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    const res = await kit.post(k.headers, '', {
      code: await seeded.code('G'),
      method: 'camera',
      scanId: key(),
    });
    // The Lobby shows its own screen for a refusal: the guest goes to the desk, nothing is admitted.
    expect(await res.json()).toEqual({ screen: 'see_desk', overridable: false });
  });
});

describe('the pass side narrower than the door side', () => {
  it('refuses a kind the pass leaves out although the scanner takes it', async () => {
    const { tpl, headers } = await door(['live', 'print']);
    const pass = await kit.scanPass(tpl);
    const seeded = await seedRolling(kit, pass);
    await run(
      kit.env.DB,
      `INSERT OR REPLACE INTO pass_check_in (pass_id, org_id, rules, updated_at) VALUES (?, ?, '{"acceptedCodes":["print"]}', 1)`,
      [pass.id, pass.orgId],
    );
    expect(
      await out(await act(headers, { code: await seeded.code('G'), method: 'camera' })),
    ).toMatchObject({ kind: 'refused', reason: 'code_not_accepted' });
  });

  it('intersects a pass set with a wider event set', () => {
    expect(mergeAcceptedLayers({ pass: ['print'], event: ['live', 'print'] }).kinds).toEqual([
      'print',
    ]);
  });
});
