import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setAtRest } from '../../../../test/helpers/at-rest.ts';
import { TEST_NOW } from '../../../../test/helpers/index.ts';
import { act, kit, out, setupActionFixture } from './act-test-fixtures.ts';
import { LIST, ticketTemplate } from './offline-test-fixtures.ts';
import { key, setPass } from './test-kit.ts';

const STATES = [
  ['switches off', { column: false, redact: false }],
  ['switches on', { column: true, redact: true }],
] as const;

beforeAll(setupActionFixture);
afterEach(() => {
  setAtRest();
  kit.clock.set(TEST_NOW);
});

describe.each(STATES)('a read by code with %s', (_name, state) => {
  it('drops a copy of the presented code from the projected inputs', async () => {
    setAtRest(state);
    const tpl = await ticketTemplate();
    const door = await kit.scanner({ templateIds: [tpl], settings: LIST });
    const pass = await kit.scanPass(tpl);
    const code = await kit.codeOf(pass.id);
    await setPass(kit, pass.id, 'personalization = ?', [
      JSON.stringify({ memberName: `Ref ${code}` }),
    ]);
    const res = await kit.post(door.headers, '/resolve', {
      idempotencyKey: key(),
      input: { code, method: 'manual' },
      clientTs: kit.clock.now(),
    });
    const text = JSON.stringify(await res.json());
    expect(text).toContain('"kind":"ready"');
    expect(text).not.toContain(code);
    const acted = JSON.stringify(await out(await act(door.headers, { code, method: 'manual' })));
    expect(acted).not.toContain(code);
  });
});
