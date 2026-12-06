import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { rosterHash } from '../../../web/scan/offline/hash.ts';
import { first } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { newPassCode } from '../passes/new-code.ts';
import { SCAN_CODE_SENTINEL } from '../passes/scan-code-at-rest.ts';
import { act, kit as actKit, out, setupActionFixture } from './act-test-fixtures.ts';
import { scopeOf } from './card-projection.ts';
import { buildDisplay } from './display.ts';
import { createDisplayFixture, ctx, SCAN_CODE } from './display-split-fixture.ts';
import { LIST, rosterOf, ticketTemplate } from './offline-test-fixtures.ts';
import { passSecretSpellings } from './projection-privacy.ts';
import { tagScanFixture } from './tags-scan-test-fixtures.ts';

const STATES = [
  ['switches off', { column: false, redact: false }],
  ['switches on', { column: true, redact: true }],
] as const;

const display = createDisplayFixture();
let tags: Awaited<ReturnType<typeof tagScanFixture>>;

beforeAll(async () => {
  await setupActionFixture();
  tags = await tagScanFixture();
});
afterEach(() => {
  setAtRest();
  actKit.clock.set(TEST_NOW);
});

describe.each(STATES)('scanner flows with %s', (_name, state) => {
  it('a New code puts the old roster hash in the delta as voided, and lists the new one', async () => {
    setAtRest(state);
    const tpl = await ticketTemplate();
    const pass = await actKit.scanPass(tpl);
    const oldCode = pass.scanCode ?? '';
    const door = await actKit.scanner({ templateIds: [tpl], settings: LIST });
    actKit.clock.advance(60_000);
    const since = actKit.clock.now();
    actKit.clock.advance(1000);
    await newPassCode(jobCtxOf({ ctx: actKit.ctx }), { type: 'system', id: null }, pass.id, null);
    const rotation = await first<{ old_roster_hash: string }>(
      actKit.env.DB,
      'SELECT old_roster_hash FROM scan_code_rotations WHERE pass_id = ?',
      [pass.id],
    );
    expect(rotation?.old_roster_hash).toBe(await rosterHash(oldCode));
    const delta = (await (await actKit.get(door.headers, `/roster?since=${since}`)).json()) as {
      entries: { h: string; status: string }[];
    };
    expect(delta.entries).toContainEqual(
      expect.objectContaining({ h: await rosterHash(oldCode), status: 'voided' }),
    );
    const fresh = await rosterHash(await actKit.codeOf(pass.id));
    expect(delta.entries).toContainEqual(expect.objectContaining({ h: fresh, status: 'active' }));
    expect((await rosterOf(door.headers)).entries.map((e) => e.h)).not.toContain(
      await rosterHash(oldCode),
    );
  });

  it('binds a tag by the pass code and by no stored form of it', async () => {
    setAtRest(state);
    const s = await tags.desk();
    const { pass, card } = await tags.pass();
    const code = card.code;
    for (const stored of [await sha256Hex(code), await rosterHash(code)]) {
      const res = await tags.bind(s, {
        card: { code: stored, method: 'camera' },
        tag: tags.read(),
      });
      expect(res.status).not.toBe(200);
      expect(JSON.stringify(await res.json())).not.toContain(pass.id);
    }
    expect((await tags.bind(s, { card, tag: tags.read() })).status).toBe(200);
  });

  it.each([
    ['a changed pass JSON', true],
    ['an unchanged pass JSON', false],
  ])(
    'shows neither the code, its digest nor the placeholder on a value result with %s',
    async (_label, moves) => {
      setAtRest(state);
      const base = actKit.template.passJson as { generic?: Record<string, unknown> };
      const tplId = await actKit.scanTemplate(
        'Value display',
        {
          actions: [
            { id: 'add', label: 'Add', kind: 'add', input: 'balance', amount: 1, repeat: 'always' },
          ],
          display: {
            v: 1,
            holder: '{{inputs.memberName}}',
            header: {},
            panels: [
              {
                id: 'p',
                rows: [
                  { id: 'r', type: 'field', label: 'Ref', value: '{{fields.ref}}' },
                  { id: 'k', type: 'field', label: 'Tag', value: '{{fields.tag}}' },
                ],
              },
            ],
          } as never,
        } as never,
        {
          passStyle: {
            generic: {
              ...base.generic,
              backFields: [
                { key: 'ref', label: 'Ref', value: '' },
                { key: 'tag', label: 'Tag', value: 'visible' },
                { key: 'bal', label: 'Balance', value: '' },
              ],
            },
          },
        },
      );
      const resolved = await actKit.registry.resolve(tplId);
      resolved.manifest.bindings.push({ to: { field: 'ref' }, value: '{{pass.scanCode}}' });
      // The first scan changes the stored JSON only when the balance is bound into it.
      if (moves) resolved.manifest.bindings.push({ to: { field: 'bal' }, value: '{{balance}}' });
      const pass = await actKit.scanPass(tplId, { balance: 1 });
      const code = pass.scanCode ?? '';
      const door = await actKit.scanner({
        templateIds: [tplId],
        settings: { roleWithoutSignIn: 'desk' },
      });
      const input = { code, method: 'camera' as const };
      for (let i = 0; i < 2; i++) {
        const result = await out(await act(door.headers, input, { actionId: 'add' }));
        expect(result).toMatchObject({ kind: 'ok', value: { input: 'balance' } });
        // The Tag row proves the bound fields render; the Ref row carries the code and is scrubbed.
        const rows = (result.display?.panels ?? []).flatMap((panel) => panel.rows);
        expect(rows.find((row) => row.id === 'k')).toMatchObject({
          label: 'Tag',
          value: 'visible',
        });
        expect(JSON.stringify(rows.find((row) => row.id === 'r') ?? {})).not.toContain(code);
        const text = JSON.stringify(result);
        expect(text).not.toContain(SCAN_CODE_SENTINEL);
        expect(text).not.toContain(await sha256Hex(code));
        expect(text).not.toContain(code);
      }
    },
  );

  it('shows neither the code, its digest nor the placeholder on the display', () => {
    setAtRest(state);
    const found = display.fixture();
    const digest = `d${'0'.repeat(63)}`;
    found.pass.scanCode = state.column ? digest : SCAN_CODE;
    const json = found.passJson as unknown as {
      barcodes: { message: string }[];
      generic: { backFields: { key: string; value: unknown }[] };
    };
    json.barcodes[0] = { ...(json.barcodes[0] as object), message: SCAN_CODE_SENTINEL } as never;
    json.generic.backFields.push({ key: 'barcode_sentinel', value: SCAN_CODE_SENTINEL });
    for (const role of ['door', 'desk', 'manager'] as const) {
      const input = display.inputOf(found, role);
      const text = JSON.stringify([scopeOf(ctx, input, found), buildDisplay(ctx, input)]);
      expect(text).not.toContain(SCAN_CODE_SENTINEL);
      expect(text).not.toContain(digest);
      if (!state.column) expect(text).not.toContain(SCAN_CODE);
    }
  });

  it('lists the placeholder and the column value among the pass secrets', () => {
    setAtRest(state);
    const found = display.fixture();
    found.pass.scanCode = 'column-value';
    const spellings = passSecretSpellings(found);
    expect(spellings).toContain(SCAN_CODE_SENTINEL);
    expect(spellings).toContain('column-value');
  });
});
