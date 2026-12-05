import { beforeAll, describe, expect, it } from 'vitest';
import { act, kit, out, rows, setupActionFixture } from './act-test-fixtures.ts';
import { codeOf } from './test-kit.ts';

beforeAll(setupActionFixture);

const SET = {
  id: 'seats',
  label: 'Set balance',
  kind: 'set',
  input: 'balance',
  minRole: 'desk',
  repeat: 'always',
} as const;

describe('a set on a number spends the daily amount', () => {
  it('is refused past dailyAmount and allowed under it, and its row keeps the amount out of history', async () => {
    const t = await kit.scanTemplate('Set day', { actions: [SET] });
    const s = await kit.scanner({
      templateIds: [t],
      settings: { roleWithoutSignIn: 'desk', dailyAmount: 30 },
    });
    const pass = await kit.scanPass(t, { balance: 0 });
    const set = async (value: number) =>
      out(await act(s.headers, codeOf(pass), { actionId: 'seats', value }));
    expect((await set(20)).kind).toBe('ok');
    expect(await set(40)).toMatchObject({ kind: 'refused', reason: 'limit_reached' });
    const ok = await set(25);
    expect(ok.kind).toBe('ok');
    expect(ok.value).toMatchObject({ before: 20, after: 25 });
    const [row] = await rows<{ amount: number | null }>('SELECT amount FROM scans WHERE id = ?', [
      ok.scanId ?? '',
    ]);
    expect(row?.amount).toBe(5);
  });
});
