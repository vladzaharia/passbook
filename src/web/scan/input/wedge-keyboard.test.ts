import { afterEach, describe, expect, it } from 'vitest';
import { fakeClock } from '../machine/store.test-support.ts';
import { createBus } from './bus.ts';
import type { KeyboardTagContext } from './reader/keyboard-tag.ts';
import type { RawRead } from './types.ts';
import { WEDGE_SLOW } from './wedge-detector.ts';
import { createWedgeSource, WedgeFields } from './wedge-source.ts';

const CODES: Record<string, string> = { '`': 'Backquote' };
const codeFor = (ch: string) =>
  /[A-Za-z]/.test(ch) ? `Key${ch.toUpperCase()}` : /\d/.test(ch) ? `Digit${ch}` : (CODES[ch] ?? '');

function setup(ctx: KeyboardTagContext | null, slow = false) {
  const clock = fakeClock();
  const emitted: RawRead[] = [];
  const source = createWedgeSource({
    clock,
    fields: new WedgeFields(),
    ...(slow ? { config: () => WEDGE_SLOW } : {}),
    ...(ctx ? { keyboardTag: () => ctx } : {}),
  });
  const stop = source.start((r) => emitted.push(r));
  const type = (text: string, gap = 5) => {
    for (const [i, ch] of [...text].entries()) {
      if (i > 0) clock.advance(gap);
      document.body.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          code: codeFor(ch),
          key: ch,
          shiftKey: /[A-Z]/.test(ch),
        }),
      );
    }
    clock.advance(gap);
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        code: 'Enter',
        key: 'Enter',
      }),
    );
  };
  return { emitted, type, stop };
}
const named: KeyboardTagContext = {
  role: 'scan',
  settings: { use: true, connection: 'keyboard' },
};
let stop: () => void;
afterEach(() => stop?.());

describe('wedge source keyboard tags', () => {
  it('a prefixed UID burst becomes an nfc-tag read', () => {
    const e = setup(named);
    stop = e.stop;
    e.type('`04A2B3C4D5E6F7');
    expect(e.emitted).toEqual([
      { method: 'nfc', tag: { uid: '04a2b3c4d5e6f7', tech: 'unknown', source: 'keyboard' } },
    ]);
  });

  it('a prefixed burst emits nothing while a slot is active', () => {
    const e = setup({ ...named, slotActive: true });
    stop = e.stop;
    e.type('`04A2B3C4');
    e.type('4006381333931');
    expect(e.emitted).toEqual([{ method: 'wedge', code: '4006381333931' }]);
  });

  it('barcode bursts stay wedge codes, prefixed or not', () => {
    const e = setup(named);
    stop = e.stop;
    e.type('4006381333931');
    e.type('04A2B3C4');
    expect(e.emitted).toEqual([
      { method: 'wedge', code: '4006381333931' },
      { method: 'wedge', code: '04A2B3C4' },
    ]);
  });

  it('without a keyboard reader setting a prefixed code stays a code', () => {
    const e = setup(null);
    stop = e.stop;
    e.type('`04A2B3C4');
    expect(e.emitted).toEqual([{ method: 'wedge', code: '`04A2B3C4' }]);
  });

  it('reads at the slow Bluetooth HID timing', () => {
    const e = setup(named, true);
    stop = e.stop;
    e.type('`04A2B3C4', 40);
    expect(e.emitted[0]).toMatchObject({ method: 'nfc', tag: { uid: '04a2b3c4' } });
  });

  it('a UID bad for a tag is an empty tag the device refuses locally', () => {
    const e = setup(named);
    stop = e.stop;
    e.type('`E0040100AABBCCDD');
    const sigs: string[] = [];
    const bus = createBus({
      dispatch: (ev) => ev.type === 'read' && sigs.push(`${ev.input.sig}:${ev.input.local}`),
      clock: { now: () => 0 },
      ids: { id: () => 'x' },
      origins: [],
    });
    for (const r of e.emitted) bus.emit(r);
    expect(sigs).toEqual(['t:none:not_found']);
  });
});
