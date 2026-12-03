import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureState, states } from '../machine/fixtures.test-support.ts';
import { hasCmd, resetIds, step } from '../machine/reduce.test-support.ts';
import { fakeClock } from '../machine/store.test-support.ts';
import type { ScanEvent } from '../machine/types.ts';
import { createBus } from './bus.ts';
import type { RawRead } from './types.ts';
import { WEDGE_STANDARD } from './wedge-detector.ts';
import { createWedgeSource, WedgeFields } from './wedge-source.ts';

const FRAGMENT = 'K7M2Q9XPR4TWH6VC';
const URLS = [
  `https://passbook.mobile/account/badges/setup?badge=b1#${FRAGMENT}`,
  'https://passbook.mobile/account/badges/setup?badge=b1',
  `https://PASSBOOK.MOBILE/account/badges/setup?badge=b1#${FRAGMENT}`,
  `https://passbook.mobile/account/badges/setup/#${FRAGMENT}`,
  `https://passbook.mobile/account/badges/setup?badge=b1&code=${FRAGMENT}`,
  `https://other.example/Account/Badges/Setup#${FRAGMENT}`,
  `https://passbook.mobile/account/bad\u0000ges/setup#${FRAGMENT}`,
  // A layout that remaps `/` and `#`.
  `https:;;passbook.mobile;account;badges;setup?badge=b1'${FRAGMENT}`,
];

const reads = (url: string): [string, RawRead][] => [
  ['camera', { method: 'camera', code: url, format: 'qr' }],
  ['wedge', { method: 'wedge', code: `${url}\r\n` }],
  [
    'nfc native',
    {
      method: 'nfc',
      tag: { uid: '04A2B3C4', tech: 'a', source: 'native', ndef: { type: 'U', value: url } },
    },
  ],
  [
    'nfc web',
    {
      method: 'nfc',
      tag: { tech: 'unknown', source: 'webnfc', ndef: { type: 'U', value: url } },
    },
  ],
];

function emit(raw: RawRead) {
  const events: ScanEvent[] = [];
  const bus = createBus({
    dispatch: (e) => events.push(e),
    clock: { now: () => 1 },
    ids: { id: () => 'id1' },
    origins: ['https://passbook.mobile'],
  });
  bus.emit(raw);
  return events[0] as Extract<ScanEvent, { type: 'read' }>;
}

const OFFLINE = (mode: 'list' | 'decide') =>
  fixtureState({ online: false, offline: { mode, listAt: 1, syncing: false } });
const NETWORK_CMDS = ['act', 'resolve', 'offline.decide', 'unsure.keep'] as const;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('positive control', () => {
  it('an ordinary code reaches act online and the offline decision offline', () => {
    resetIds();
    const event = emit({ method: 'camera', code: 'ABCDEFGH', format: 'qr' });
    expect(event.input.local).toBeUndefined();
    expect(hasCmd(step(states.ready(), event).cmds, 'act')).toBe(true);
    expect(hasCmd(step(OFFLINE('decide'), event).cmds, 'offline.decide')).toBe(true);
  });
});

describe.each(URLS)('setup card URL %s', (url) => {
  it.each(reads(url))(
    'a %s read is refused locally, sent, queued and logged nowhere',
    (_n, raw) => {
      resetIds();
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);
      const logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((k) =>
        vi.spyOn(console, k).mockImplementation(() => {}),
      );
      const event = emit(raw);
      expect(event.input.local).toBe('not_found');
      expect(event.input.code).toBeUndefined();
      expect(event.input.tag).toBeUndefined();
      expect(JSON.stringify(event)).not.toContain(FRAGMENT);
      for (const s of [states.ready(), OFFLINE('list'), OFFLINE('decide')]) {
        const { state, cmds } = step(s, event);
        expect(state.loop).toMatchObject({
          s: 'verdict',
          outcome: { kind: 'refused', reason: 'not_found', local: true },
        });
        for (const c of NETWORK_CMDS) expect(hasCmd(cmds, c)).toBe(false);
        expect(JSON.stringify([state, cmds])).not.toContain(FRAGMENT);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const l of logs) expect(l).not.toHaveBeenCalled();
    },
  );
});

describe('a real keyboard wedge burst', () => {
  const CODE_OF: Record<string, string> = {
    '/': 'Slash',
    '.': 'Period',
    ':': 'Semicolon',
    '?': 'Slash',
    '#': 'Digit3',
  };
  const codeFor = (ch: string) =>
    /[A-Za-z]/.test(ch)
      ? `Key${ch.toUpperCase()}`
      : /\d/.test(ch)
        ? `Digit${ch}`
        : (CODE_OF[ch] ?? '');

  function scan(text: string) {
    const clock = fakeClock();
    const emitted: RawRead[] = [];
    const stop = createWedgeSource({
      clock,
      fields: new WedgeFields(),
      config: () => WEDGE_STANDARD,
      onHuman: () => {},
      onFocus: () => {},
      onBadLayout: () => {},
    }).start((r) => emitted.push(r));
    const button = document.createElement('button');
    document.body.append(button);
    button.focus();
    for (const [i, ch] of [...`${text}\n`].entries()) {
      if (i > 0) clock.advance(8);
      const key = ch === '\n' ? 'Enter' : ch;
      button.dispatchEvent(
        new KeyboardEvent('keydown', {
          bubbles: true,
          cancelable: true,
          key,
          code: key === 'Enter' ? 'Enter' : codeFor(ch),
        }),
      );
    }
    stop();
    return emitted;
  }

  it.each(URLS)('%s is refused and the secret goes nowhere', (url) => {
    resetIds();
    const emitted = scan(url);
    expect(emitted.length).toBeGreaterThan(0);
    for (const raw of emitted) {
      const event = emit(raw);
      expect(event.input.local).toBe('not_found');
      // The burst reads key codes, so the wedge emits lowercase.
      expect(JSON.stringify(event).toLowerCase()).not.toContain(FRAGMENT.toLowerCase());
      expect(hasCmd(step(OFFLINE('decide'), event).cmds, 'offline.decide')).toBe(false);
    }
  });
});
