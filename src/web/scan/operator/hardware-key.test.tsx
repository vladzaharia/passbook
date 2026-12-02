import { render } from '@testing-library/react';
import { useMemo } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WEDGE_SLOW, WEDGE_STANDARD } from '../input/wedge-detector.ts';
import { WEDGE_SCAN_EVENT } from '../input/wedge-source.ts';
import { fakeClock } from '../machine/store.test-support.ts';
import { useOperatorKeys } from './use-operator-keys.ts';

/** Which keys tell the console a keyboard is attached: the signal rows of the input-mode table. */
function setup() {
  const clock = fakeClock();
  const hardware = vi.fn();
  const commands: string[] = [];
  function Host() {
    const options = useMemo(() => ({ clock, timeOf: () => clock.now(), onHardware: hardware }), []);
    useOperatorKeys(
      () => ({
        views: ['activity', 'problems'],
        fieldText: false,
        record: true,
        rollCall: false,
        walkIn: false,
        undoable: true,
      }),
      (c) => commands.push(c.c),
      options,
    );
    return (
      <>
        <input aria-label="Field" data-operator-search />
        <button type="button">Row</button>
      </>
    );
  }
  const view = render(<Host />);
  const key = (init: KeyboardEventInit, target: Element = document.body) => {
    target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );
  };
  return { clock, hardware, commands, key, view };
}

afterEach(() => {
  document.body.replaceChildren();
});

describe('a key only a keyboard sends flips the mode', () => {
  it.each([
    ['a Ctrl chord', { key: 'k', ctrlKey: true }],
    ['a Meta chord', { key: 'k', metaKey: true }],
    ['an Alt chord', { key: '1', altKey: true }],
    ['an arrow key', { key: 'ArrowDown' }],
    ['Escape', { key: 'Escape' }],
    ['Tab', { key: 'Tab' }],
  ])('%s', (_name, init) => {
    const h = setup();
    h.clock.advance(500);
    h.key(init);
    expect(h.hardware).toHaveBeenCalledTimes(1);
  });

  it('a lone letter outside a field, once the gate releases it, and it still does its job', () => {
    const h = setup();
    h.key({ key: 'n' });
    expect(h.hardware).not.toHaveBeenCalled();
    h.clock.advance(500);
    expect(h.hardware).toHaveBeenCalledTimes(1);
    expect(h.commands).toEqual(['note']);
  });

  it('a fast typist run outside a field, replayed into search', () => {
    const h = setup();
    for (const ch of 'mar') {
      h.key({ key: ch });
      h.clock.advance(20);
    }
    h.clock.advance(1000);
    expect(h.hardware).toHaveBeenCalled();
    expect(h.commands).toContain('type');
  });

  it('a chord still acts on the same keystroke', () => {
    const h = setup();
    h.clock.advance(500);
    h.key({ key: 'k', ctrlKey: true });
    expect(h.commands).toEqual(['focus-search']);
  });
});

describe('a real keyboard Tab after a quiet spell', () => {
  it('flips, with the field idle', () => {
    const h = setup();
    h.clock.advance(500);
    h.key({ key: 'Tab' });
    expect(h.hardware).toHaveBeenCalledTimes(1);
  });
});

describe('what never flips it', () => {
  it('a wedge burst, with its Tab suffix', () => {
    const h = setup();
    h.clock.advance(500);
    for (const ch of 'OABC1234') {
      h.key({ key: ch });
      h.clock.advance(10);
    }
    h.key({ key: 'Tab' });
    window.dispatchEvent(new Event(WEDGE_SCAN_EVENT));
    h.clock.advance(1000);
    expect(h.hardware).not.toHaveBeenCalled();
    expect(h.commands).toEqual([]);
  });

  it.each([
    ['Enter', 10],
    ['Tab', 10],
  ])('a wedge burst with a %s suffix at %s ms gaps', (suffix, gap) => {
    const h = setup();
    h.clock.advance(500);
    for (const ch of 'OABC1234') {
      h.key({ key: ch });
      h.clock.advance(gap);
    }
    h.key({ key: suffix });
    window.dispatchEvent(new Event(WEDGE_SCAN_EVENT));
    h.clock.advance(1000);
    expect(h.hardware).not.toHaveBeenCalled();
  });

  it.each(['Enter', 'Tab'])('a slow reader (120 ms) ends with %s without flipping', (suffix) => {
    const h = setup();
    const field = document.querySelector('input') as HTMLInputElement;
    field.focus();
    h.clock.advance(500);
    h.key({ key: 'A' }, field);
    h.clock.advance(120);
    h.key({ key: suffix }, field);
    window.dispatchEvent(new Event(WEDGE_SCAN_EVENT));
    h.clock.advance(1000);
    expect(h.hardware).not.toHaveBeenCalled();
  });

  it.each(['Enter', 'Tab'])(
    'a slow reader (80 to 150 ms apart) typing outside a field, ended by %s, does not flip (#588)',
    (suffix) => {
      const h = setup();
      h.clock.advance(500);
      for (const gap of [0, 90, 150, 110, 80, 140]) {
        h.clock.advance(gap);
        h.key({ key: '7' });
      }
      h.clock.advance(120);
      // The wedge source sees the suffix first and takes the run as a scan.
      window.dispatchEvent(new Event(WEDGE_SCAN_EVENT));
      h.key({ key: suffix });
      h.clock.advance(2000);
      expect(h.hardware).not.toHaveBeenCalled();
    },
  );

  it('a person typing two letters flips once the run goes quiet, not on the keys themselves (#588)', () => {
    const h = setup();
    h.clock.advance(500);
    h.key({ key: 'o' });
    h.clock.advance(100);
    h.key({ key: 'p' });
    expect(h.hardware).not.toHaveBeenCalled();
    h.clock.advance(WEDGE_SLOW.idleAcceptMs + WEDGE_STANDARD.maxGapMs + 1);
    expect(h.hardware).toHaveBeenCalledTimes(1);
  });

  it('a person typing flips on the first key after a pause longer than the slow gap', () => {
    const h = setup();
    h.clock.advance(500);
    h.key({ key: 'o' });
    h.clock.advance(200);
    h.key({ key: 'p' });
    h.clock.advance(WEDGE_SLOW.maxGapMs + 1);
    h.key({ key: 'm' });
    expect(h.hardware).toHaveBeenCalled();
  });

  it('letters typed into a field, which an on-screen keyboard sends too', () => {
    const h = setup();
    const field = document.querySelector('input') as HTMLInputElement;
    field.focus();
    h.key({ key: 'a' }, field);
    h.clock.advance(500);
    h.key({ key: 'b' }, field);
    h.clock.advance(500);
    expect(h.hardware).not.toHaveBeenCalled();
  });

  it('Enter', () => {
    const h = setup();
    h.clock.advance(500);
    h.key({ key: 'Enter' });
    expect(h.hardware).not.toHaveBeenCalled();
  });
});
