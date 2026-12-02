import { render } from '@testing-library/react';
import { useMemo } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeClock } from '../machine/store.test-support.ts';
import { actOnRowCommand, focusedRowList } from './lists/row-keys.ts';
import { useOperatorKeys } from './use-operator-keys.ts';

function setup(rowFocus: boolean) {
  const clock = fakeClock();
  const acted: string[] = [];
  function Host() {
    const options = useMemo(() => ({ clock, timeOf: () => clock.now() }), []);
    useOperatorKeys(
      () => ({
        views: ['activity'],
        fieldText: false,
        record: !rowFocus,
        rollCall: true,
        walkIn: false,
        rowList: focusedRowList(),
        undoable: false,
      }),
      (c) => {
        if (actOnRowCommand(c.c)) return;
        if (c.c === 'out' || c.c === 'safe' || c.c === 'gone') acted.push(c.c);
      },
      options,
    );
    return (
      <>
        <ul>
          <li data-row-list="inside">
            <button type="button" className="op-row-main" data-roving>
              Row
            </button>
            <button type="button" className="op-row-btn" onClick={() => acted.push('row-out')}>
              Out
            </button>
            <button type="button" className="op-rc-btn" data-kind="safe" />
          </li>
        </ul>
        <section data-operator-record>
          <h2 data-operator-heading tabIndex={-1}>
            Maya
          </h2>
        </section>
      </>
    );
  }
  render(<Host />);
  const focus = rowFocus
    ? document.querySelector<HTMLElement>('.op-row-main')
    : document.querySelector<HTMLElement>('[data-operator-heading]');
  focus?.focus();
  const key = (k: string) =>
    focus?.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
  /** A reader typing `text` with `gap` ms between keys, then `end`. */
  const read = (text: string, gap: number, end: 'Enter' | 'Tab') => {
    clock.advance(1000);
    for (const ch of text) {
      key(ch);
      clock.advance(gap);
    }
    key(end);
    clock.advance(1000);
  };
  return { clock, acted, key, read };
}

afterEach(() => document.body.replaceChildren());

describe.each([
  ['a focused row', true],
  ['an open record', false],
])('a slow reader (80 to 150 ms a key) with %s', (_name, row) => {
  it.each([
    ['o1234', 'Enter', 100],
    ['s5o9x', 'Tab', 120],
    ['x77', 'Enter', 150],
    ['o1234', 'Enter', 81],
  ] as const)('%s then %s at %s ms changes nothing', (code, end, gap) => {
    const h = setup(row);
    h.read(code, gap, end);
    expect(h.acted).toEqual([]);
  });
});

describe('a deliberate O', () => {
  it('still marks out on a focused row, after the slow gap and not before', () => {
    const h = setup(true);
    h.clock.advance(1000);
    h.key('o');
    h.clock.advance(150);
    expect(h.acted).toEqual([]);
    h.clock.advance(1);
    expect(h.acted).toEqual(['row-out']);
  });

  it('still acts on an open record', () => {
    const h = setup(false);
    h.clock.advance(1000);
    h.key('o');
    h.clock.advance(151);
    expect(h.acted).toEqual(['out']);
  });
});
