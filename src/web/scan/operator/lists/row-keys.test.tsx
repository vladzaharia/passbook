import { act, render } from '@testing-library/react';
import { useMemo } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeClock } from '../../machine/store.test-support.ts';
import { useOperatorKeys } from '../use-operator-keys.ts';
import { actOnFocusedRow, actOnRowCommand, focusedRowList } from './row-keys.ts';

afterEach(() => {
  document.body.replaceChildren();
});

function Rows({ onMark }: { onMark: (what: string) => void }) {
  return (
    <>
      <ul>
        {['a', 'b', 'c'].map((id) => (
          <li key={`in-${id}`} className="op-row" data-row-list="inside" data-row-key={`in-${id}`}>
            <button type="button" className="op-row-main" data-roving>
              {id}
            </button>
            <button type="button" className="op-row-btn" onClick={() => onMark(`out-${id}`)}>
              Mark out
            </button>
          </li>
        ))}
      </ul>
      <ul>
        {['x', 'y'].map((id) => (
          <li key={`rc-${id}`} className="op-row" data-row-list="roll">
            <button type="button" className="op-row-main" data-roving>
              {id}
            </button>
            <button
              type="button"
              className="op-rc-btn"
              data-kind="safe"
              onClick={() => onMark(`safe-${id}`)}
            >
              Safe
            </button>
            <button
              type="button"
              className="op-rc-btn"
              data-kind="out"
              onClick={() => onMark(`gone-${id}`)}
            >
              Out
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

const rowMain = (text: string) =>
  [...document.querySelectorAll<HTMLElement>('.op-row-main')].find((b) => b.textContent === text);

describe('actOnFocusedRow', () => {
  it('presses the row button and moves focus to the next row', () => {
    const marks: string[] = [];
    render(<Rows onMark={(m) => marks.push(m)} />);
    rowMain('x')?.focus();
    expect(focusedRowList()).toBe('roll');
    expect(actOnFocusedRow('safe')).toBe(true);
    expect(marks).toEqual(['safe-x']);
    expect(document.activeElement).toBe(rowMain('y'));
    expect(actOnFocusedRow('gone')).toBe(true);
    expect(marks).toEqual(['safe-x', 'gone-y']);
  });

  it('marks out a focused Who’s in row only, and falls back to the row before at the end', () => {
    const marks: string[] = [];
    render(<Rows onMark={(m) => marks.push(m)} />);
    rowMain('c')?.focus();
    expect(actOnFocusedRow('safe')).toBe(false);
    expect(actOnFocusedRow('out')).toBe(true);
    expect(marks).toEqual(['out-c']);
    expect(document.activeElement).toBe(rowMain('b'));
  });

  it('does nothing without a focused row', () => {
    render(<Rows onMark={() => {}} />);
    expect(focusedRowList()).toBeNull();
    expect(actOnFocusedRow('out')).toBe(false);
  });
});

describe('bare o, s and x on a focused row', () => {
  function setup(start: string) {
    const clock = fakeClock();
    const marks: string[] = [];
    const heldSeen: (string | null)[] = [];
    function Host({ mode }: { mode: string }) {
      const options = useMemo(() => ({ clock, timeOf: () => clock.now(), mode }), [mode]);
      useOperatorKeys(
        () => ({
          views: ['activity', 'problems', 'inside'],
          fieldText: false,
          record: false,
          rollCall: false,
          walkIn: false,
          rowList: focusedRowList(),
          undoable: false,
          recordId: 'p1',
        }),
        (c, held) => {
          heldSeen.push(held?.recordId ?? null);
          actOnRowCommand(c.c, held?.row);
        },
        options,
      );
      return <Rows onMark={(m) => marks.push(m)} />;
    }
    const view = render(<Host mode="keys" />);
    const target = rowMain(start) as HTMLElement;
    target.focus();
    const key = (k: string, init: KeyboardEventInit = {}) =>
      (document.activeElement ?? target).dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }),
      );
    const mode = (m: string) => view.rerender(<Host mode={m} />);
    return { clock, marks, key, mode, heldSeen };
  }

  it('O marks out the focused Who’s in row when typed alone', () => {
    const h = setup('a');
    h.clock.advance(500);
    h.key('o');
    h.clock.advance(500);
    expect(h.marks).toEqual(['out-a']);
  });

  it('S and X mark the focused roll-call row, and O does nothing there', () => {
    const h = setup('x');
    h.clock.advance(500);
    h.key('o');
    h.clock.advance(500);
    h.key('s');
    h.clock.advance(500);
    expect(h.marks).toEqual(['safe-x']);
  });

  it.each(['o1234', 's5o9x', 'x2s0o'])('a barcode burst %s scans and acts on no row', (code) => {
    const h = setup('a');
    h.clock.advance(500);
    for (const ch of code) {
      h.key(ch);
      h.clock.advance(10);
    }
    h.clock.advance(1000);
    expect(h.marks).toEqual([]);
  });

  it('a burst on a roll-call row marks no one either', () => {
    const h = setup('x');
    h.clock.advance(500);
    for (const ch of 'x7s3') {
      h.key(ch);
      h.clock.advance(10);
    }
    h.clock.advance(1000);
    expect(h.marks).toEqual([]);
  });

  it('acts on the row it was pressed on, not the one focus has reached when the timer fires', () => {
    const h = setup('a');
    h.clock.advance(500);
    h.key('o');
    rowMain('b')?.focus();
    h.clock.advance(500);
    expect(h.marks).toEqual(['out-a']);
  });

  it.each([
    ['Down', 'ArrowDown', {}],
    ['Up', 'ArrowUp', {}],
    ['Escape', 'Escape', {}],
    ['Alt+1', '1', { altKey: true }],
  ])('%s right behind O cancels it', (_name, k, init) => {
    const h = setup('a');
    h.clock.advance(500);
    h.key('o');
    rowMain('b')?.focus();
    h.key(k, init);
    h.clock.advance(1000);
    expect(h.marks).toEqual([]);
  });

  it('hands the open record along with the key, for the record-zone O', () => {
    const h = setup('a');
    h.clock.advance(500);
    h.key('o');
    h.clock.advance(500);
    expect(h.heldSeen).toEqual(['p1']);
  });

  it('a modifier alone does not cancel it', () => {
    const h = setup('a');
    h.clock.advance(500);
    h.key('o');
    h.key('Shift', { shiftKey: true });
    h.clock.advance(500);
    expect(h.marks).toEqual(['out-a']);
  });

  it('a pointer press, the window losing focus, and a switch of input mode each cancel it', () => {
    const h = setup('a');
    h.clock.advance(500);
    h.key('o');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    h.clock.advance(1000);
    h.key('o');
    act(() => void window.dispatchEvent(new Event('blur')));
    h.clock.advance(1000);
    h.key('o');
    act(() => h.mode('touch'));
    h.clock.advance(1000);
    expect(h.marks).toEqual([]);
  });
});
