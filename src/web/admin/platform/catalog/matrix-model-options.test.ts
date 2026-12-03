import { describe, expect, it } from 'vitest';
import { reviewItems } from './draft-edits.ts';
import { BASE_VALUES, draftOf } from './fixtures.ts';
import { buildMatrix, editedCount, filterMatrix, type Matrix } from './matrix-model.ts';

const rowOf = (m: Matrix, id: string) =>
  m.areas.flatMap((a) => a.rows).find((r) => r.id === id) ?? expect.fail(`no row ${id}`);
const has = (m: Matrix, id: string) => m.areas.some((a) => a.rows.some((r) => r.id === id));

const values = {
  ...BASE_VALUES,
  trial: { ...BASE_VALUES.trial, nfc: 'off', 'scanning.rules': 'basic' },
  starter: { ...BASE_VALUES.starter, nfc: 'basic', 'scanning.rules': 'inout' },
  standard: { ...BASE_VALUES.standard, nfc: 'secure', 'scanning.rules': 'capacity' },
};
const base = draftOf(values);

describe('option rows in buildMatrix', () => {
  const m = buildMatrix({ draft: base, base });

  it('replaces the feature row with one row per option, in the same area', () => {
    expect(has(m, 'nfc')).toBe(false);
    const wallets = m.areas.find((a) => a.title === 'Wallets and delivery');
    const ids = wallets?.rows.map((r) => r.id) ?? [];
    expect(ids.indexOf('nfc#secure')).toBe(ids.indexOf('nfc#basic') + 1);
    expect(rowOf(m, 'nfc#secure').key).toBe('nfc');
    expect(rowOf(m, 'nfc#secure').parentLabel).toBe('NFC tags');
    expect(has(m, 'brand.mark')).toBe(true);
    expect(has(m, 'api.rateTier')).toBe(true);
  });

  it('reads each plan state from the feature value', () => {
    const read = (id: string) => rowOf(m, id).cells.map((c) => c.option?.read.state);
    expect(read('nfc#basic')).toEqual(['off', 'on', 'on']);
    expect(read('nfc#secure')).toEqual(['off', 'off', 'on']);
    expect(read('scanning.rules#inout')).toEqual(['off', 'on', 'on']);
    expect(rowOf(m, 'scanning.rules#basic').cells[0]?.option?.read.locked).toBe('base');
  });

  it('counts option rows in the area bars', () => {
    const wallets = m.areas.find((a) => a.title === 'Wallets and delivery');
    expect(wallets?.counts[0]?.total).toBe(wallets?.rows.length);
    const rows = wallets?.rows ?? [];
    const onFor = (i: number) => rows.filter((r) => !r.cells[i]?.off).length;
    expect(wallets?.counts.map((c) => c.on)).toEqual([0, 1, 2].map(onFor));
  });

  it('marks only the option whose state changed as edited and pending', () => {
    const edited = buildMatrix({ draft: base, base, edits: { starter: { nfc: 'secure' } } });
    const cells = (id: string) => rowOf(edited, id).cells[1];
    expect(cells('nfc#secure')).toMatchObject({ edited: true, pending: true });
    expect(cells('nfc#secure')?.option).toMatchObject({
      text: 'On',
      baseText: 'Off',
      storedText: 'Off',
    });
    expect(cells('nfc#basic')).toMatchObject({ edited: false, pending: false });
    expect(editedCount(edited)).toBe(1);
  });

  it('marks both options when the level moves across them', () => {
    const edited = buildMatrix({ draft: base, base, edits: { standard: { nfc: 'off' } } });
    expect(editedCount(edited)).toBe(2);
    expect(reviewItems(edited)).toEqual([
      expect.objectContaining({
        plan: 'standard',
        key: 'nfc',
        label: 'NFC tags',
        from: 'Basic NFC tags, Secure NFC tags',
        to: 'None',
      }),
    ]);
  });

  it('shows nothing as edited without a base', () => {
    const none = buildMatrix({ draft: base, edits: { starter: { nfc: 'secure' } } });
    expect(editedCount(none)).toBe(0);
  });

  it('flags an option row that differs by plan', () => {
    expect(rowOf(m, 'nfc#secure').differsByPlan).toBe(true);
    const flat = buildMatrix({
      draft: draftOf({
        trial: { nfc: 'basic' },
        starter: { nfc: 'basic' },
        standard: { nfc: 'basic' },
      }),
    });
    expect(rowOf(flat, 'nfc#basic').differsByPlan).toBe(false);
  });
});

describe('filterMatrix with option rows', () => {
  const m = buildMatrix({ draft: base, base, edits: { starter: { nfc: 'secure' } } });
  const ids = (f: Matrix) => f.areas.flatMap((a) => a.rows.map((r) => r.id));

  it('Edited keeps only the edited option line', () => {
    expect(ids(filterMatrix(m, { filter: 'edited' }))).toEqual(['nfc#secure']);
  });

  it('Differ by plan keeps the options that differ', () => {
    const differ = ids(filterMatrix(m, { filter: 'differ' }));
    expect(differ).toContain('nfc#basic');
    expect(differ).not.toContain('scanning.rules#basic');
  });

  it('searches the option label, the feature label and the key', () => {
    expect(ids(filterMatrix(m, { query: 'secure nfc' }))).toEqual(['nfc#secure']);
    expect(ids(filterMatrix(m, { query: 'nfc' }))).toEqual(
      expect.arrayContaining(['nfc#basic', 'nfc#secure']),
    );
    expect(ids(filterMatrix(m, { query: 'scanning.rules' }))).toEqual([
      'scanning.rules#basic',
      'scanning.rules#inout',
      'scanning.rules#capacity',
    ]);
  });
});
