import { describe, expect, it } from 'vitest';
import { cellId } from './draft-edits.ts';
import { draftOf } from './fixtures.ts';
import { buildMatrix } from './matrix-model.ts';
import { readPatchProblems } from './patch-problems.ts';

const matrix = buildMatrix({ draft: draftOf() });
const plan = matrix.plans[0]?.id ?? '';
const name = matrix.plans[0]?.name ?? '';

describe('readPatchProblems', () => {
  it.each([
    ['unknown_key', 'Unknown feature.'],
    ['null_not_allowed', 'Needs a value.'],
    ['invalid_value', 'Not a valid value.'],
    ['set_and_removed', 'Set and removed.'],
  ])('places %s on its cell', (code, text) => {
    const out = readPatchProblems(
      [{ path: `/planValues/${plan}/api.rateTier`, message: 'raw', code }],
      matrix,
    );
    expect(out.cells.get(cellId(plan, 'api.rateTier'))).toBe(text);
    expect(out.list[0]).toContain(`${name}: ${text}`);
  });

  it('names a split feature as the other surfaces do', () => {
    const out = readPatchProblems(
      [
        {
          path: `/planValues/${plan}/templates.stylesBlocked`,
          message: 'raw',
          code: 'invalid_value',
        },
      ],
      matrix,
    );
    expect(out.list[0]).toBe(`Pass styles, ${name}: Not a valid value.`);
  });

  it('places a removeValues path on its cell', () => {
    const out = readPatchProblems(
      [{ path: `/removeValues/${plan}/templates`, message: 'raw', code: 'invalid_value' }],
      matrix,
    );
    expect(out.cells.has(cellId(plan, 'templates'))).toBe(true);
  });

  it('unescapes ~1 and ~0 in pointer segments', () => {
    const odd = { ...matrix, plans: [{ ...matrix.plans[0]!, id: 'a/b~c', name: 'Odd' }] };
    const out = readPatchProblems(
      [{ path: '/planValues/a~1b~0c/templates', message: 'raw', code: 'invalid_value' }],
      odd,
    );
    expect(out.cells.has(cellId('a/b~c', 'templates'))).toBe(true);
  });

  it('reports a plan-level unknown without a cell', () => {
    const out = readPatchProblems(
      [{ path: '/planValues/ghost', message: 'Unknown plan.', code: 'unknown' }],
      matrix,
    );
    expect(out.cells.size).toBe(0);
    expect(out.list).toEqual(['ghost: Not found.']);
  });

  it('lists a path it cannot place with the server message', () => {
    const out = readPatchProblems(
      [{ path: '/rows/3', message: 'Unknown row.', code: 'unknown' }],
      matrix,
    );
    expect(out.cells.size).toBe(0);
    expect(out.list).toEqual(['Unknown row.']);
  });

  it('shows the server message for an unknown code', () => {
    const out = readPatchProblems(
      [{ path: `/planValues/${plan}/templates`, message: 'Too odd.', code: 'brand_new' }],
      matrix,
    );
    expect(out.cells.get(cellId(plan, 'templates'))).toBe('Too odd.');
  });

  it.each([
    ['no leading slash', `planValues/${plan}/templates`],
    ['empty', ''],
    ['extra segments', `/planValues/${plan}/templates/extra`],
  ])('lists a %s path with the server message', (_name, path) => {
    const out = readPatchProblems([{ path, message: 'Raw.', code: 'invalid_value' }], matrix);
    expect(out.cells.size).toBe(0);
    expect(out.list).toEqual(['Raw.']);
  });

  it('shows the server message when the code is missing', () => {
    const out = readPatchProblems(
      [{ path: `/planValues/${plan}/templates`, message: 'No code.' }],
      matrix,
    );
    expect(out.cells.get(cellId(plan, 'templates'))).toBe('No code.');
  });
});
