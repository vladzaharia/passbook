import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { passHoldsCode } from './credential-input.ts';
import { LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { seedRolling } from './rolling-test-fixtures.ts';
import { setPass } from './test-kit.ts';

const STATES = [
  ['switches off', { column: false, redact: false }],
  ['switches on', { column: true, redact: true }],
] as const;
const KEY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, 26);

beforeAll(setupActionFixture);
afterEach(() => {
  setAtRest();
  kit.clock.set(TEST_NOW);
});

describe.each(STATES)('the static refusal with %s', (_name, state) => {
  it('refuses a barcode-matched read of a rolling pass that has no scan code', async () => {
    setAtRest(state);
    const tpl = await ticketTemplate();
    const scanner = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    await seedRolling(kit, pass);
    const legacy = 'LEGACY-BARCODE-0042';
    const hash = await sha256Hex(legacy);
    await withoutTrigger(kit.env.DB, 'pass_credential_transfer_required', () =>
      withoutTrigger(kit.env.DB, 'pass_credential_lookup_revision_guard', () =>
        setPass(kit, pass.id, 'scan_code = NULL, barcode_hash = ?', [hash]),
      ),
    );
    const o = await out(await act(scanner.headers, { code: legacy, method: 'camera' }));
    expect(o).toMatchObject({ kind: 'refused', reason: 'rolling_static' });
  });

  it('holds the code for a null column only when the typed text is no code', async () => {
    setAtRest(state);
    expect(await passHoldsCode(null, 'legacy barcode')).toBe(true);
    expect(await passHoldsCode(null, KEY)).toBe(false);
  });

  it('holds the code for an unconverted row and for a converted one', async () => {
    setAtRest(state);
    expect(await passHoldsCode(KEY, KEY.toLowerCase())).toBe(true);
    expect(await passHoldsCode(await sha256Hex(KEY), KEY)).toBe(true);
    expect(await passHoldsCode(await sha256Hex(KEY), 'ZZZZZZZZZZZZZZZZZZZZZZZZZZ')).toBe(false);
  });
});
