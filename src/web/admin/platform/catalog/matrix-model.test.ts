import { describe, expect, it } from 'vitest';
import { BASE_VALUES, draftOf } from './fixtures.ts';
import { buildMatrix, editedCount, filterMatrix, type Matrix, REMOVE } from './matrix-model.ts';

const rowOf = (m: Matrix, key: string) =>
  m.areas.flatMap((a) => a.rows).find((r) => r.key === key) ?? expect.fail(`no row ${key}`);

describe('buildMatrix', () => {
  const m = buildMatrix({ draft: draftOf(), base: draftOf() });

  it('orders plan columns by rank, leaves off-ladder plans out, and keeps icon ids', () => {
    expect(m.plans.map((p) => [p.id, p.iconId])).toEqual([
      ['trial', 'trial'],
      ['starter', 'starter'],
      ['standard', 'standard-icon'],
    ]);
  });

  it('reads limits, unlimited, flags and levels in the same form as the org Features tab', () => {
    expect(rowOf(m, 'templates').cells.map((c) => c.text)).toEqual(['3', '10', 'No limit']);
    expect(rowOf(m, 'wallet.google').cells.map((c) => c.text)).toEqual(['Off', 'On', 'On']);
    expect(rowOf(m, 'brand.mark').cells.map((c) => c.value)).toEqual(['full', 'quiet', 'none']);
  });

  it('treats a key a plan lacks as off, not as an error', () => {
    const cell = rowOf(m, 'domains').cells[0];
    expect(cell).toMatchObject({ value: undefined, text: 'Off', off: true, edited: false });
  });

  it('flags rows whose plans differ', () => {
    expect(rowOf(m, 'templates').differsByPlan).toBe(true);
    const flat = buildMatrix({
      draft: draftOf({ trial: { print: 1 }, starter: { print: 1 }, standard: { print: 1 } }),
    });
    expect(rowOf(flat, 'print').differsByPlan).toBe(false);
    expect(rowOf(flat, 'nfc').differsByPlan).toBe(false);
  });

  it('counts what is on per plan in each area, with the area size', () => {
    const wallets = m.areas.find((a) => a.title === 'Wallets and delivery');
    const google = wallets?.counts.map((c) => c.on);
    expect(google?.[0]).toBe(0);
    expect(wallets?.counts[1]?.on).toBe(1);
    expect(wallets?.counts[0]?.total).toBe(wallets?.rows.length);
  });

  it('marks cells edited against the published version, and pending ones against the draft', () => {
    const draft = draftOf({ ...BASE_VALUES, starter: { ...BASE_VALUES.starter, templates: 12 } });
    const edited = buildMatrix({
      draft,
      base: draftOf(),
      edits: { standard: { templates: 40 }, trial: { domains: REMOVE } },
    });
    const t = rowOf(edited, 'templates').cells;
    expect(t[1]).toMatchObject({ edited: true, pending: false, text: '12', baseText: '10' });
    expect(t[2]).toMatchObject({ edited: true, pending: true, text: '40', storedText: 'No limit' });
    expect(rowOf(edited, 'domains').cells[0]?.pending).toBe(false); // removing a missing value
    expect(editedCount(edited)).toBe(2);
  });

  it('shows nothing as edited without a base', () => {
    expect(editedCount(buildMatrix({ draft: draftOf(), edits: { trial: { templates: 9 } } }))).toBe(
      0,
    );
  });

  it('drops a value the registry would deny', () => {
    const bad = buildMatrix({ draft: draftOf({ trial: { templates: -4, 'brand.mark': 'huge' } }) });
    expect(rowOf(bad, 'templates').cells[0]?.value).toBeUndefined();
    expect(rowOf(bad, 'brand.mark').cells[0]?.value).toBeUndefined();
  });
});

describe('filterMatrix', () => {
  const m = buildMatrix({
    draft: draftOf({ ...BASE_VALUES, trial: { ...BASE_VALUES.trial, templates: 4 } }),
    base: draftOf(),
  });

  it('All keeps every row', () => {
    const all = filterMatrix(m, { filter: 'all' });
    expect(all.areas.flatMap((a) => a.rows)).toHaveLength(m.areas.flatMap((a) => a.rows).length);
  });

  it('Differ by plan keeps rows that differ and recounts the areas', () => {
    const rows = filterMatrix(m, { filter: 'differ' }).areas.flatMap((a) => a.rows);
    expect(rows.every((r) => r.differsByPlan)).toBe(true);
    expect(rows.some((r) => r.key === 'nfc')).toBe(false);
    const area = filterMatrix(m, { filter: 'differ' }).areas.find((a) => a.rows.length);
    expect(area?.counts[0]?.total).toBe(area?.rows.length);
  });

  it('Edited keeps only rows with an edited cell and drops empty areas', () => {
    const f = filterMatrix(m, { filter: 'edited' });
    expect(f.areas.flatMap((a) => a.rows.map((r) => r.key))).toEqual(['templates']);
    expect(f.areas).toHaveLength(1);
  });

  it('searches the label, case-insensitively, and reports no match as no areas', () => {
    expect(
      filterMatrix(m, { query: ' google ' }).areas.flatMap((a) => a.rows.map((r) => r.key)),
    ).toEqual(['wallet.google']);
    expect(filterMatrix(m, { query: 'zzz' }).areas).toEqual([]);
  });
});
