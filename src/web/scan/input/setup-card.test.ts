import { afterEach, describe, expect, it, vi } from 'vitest';
import { fixtureState, states } from '../machine/fixtures.test-support.ts';
import { hasCmd, resetIds, step } from '../machine/reduce.test-support.ts';
import type { ScanEvent } from '../machine/types.ts';
import { createBus } from './bus.ts';
import type { RawRead } from './types.ts';

const SECRET = 'K7M2Q9XPR4TWH6VC';
const URLS = [
  `https://passbook.mobile/account/badges/setup?badge=b1#${SECRET}`,
  'https://passbook.mobile/account/badges/setup?badge=b1',
  `https://PASSBOOK.MOBILE/account/badges/setup?badge=b1#${SECRET}`,
  `https://passbook.mobile/account/badges/setup/#${SECRET}`,
  `https://passbook.mobile/account/badges/setup?badge=b1&code=${SECRET}`,
  `https://other.example/Account/Badges/Setup#${SECRET}`,
  `https://passbook.mobile/account/bad\u0000ges/setup#${SECRET}`,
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

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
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
      expect(JSON.stringify(event)).not.toContain(SECRET);
      for (const s of [states.ready(), fixtureState({ online: false })]) {
        const { state, cmds } = step(s, event);
        expect(state.loop).toMatchObject({
          s: 'verdict',
          outcome: { kind: 'refused', reason: 'not_found', local: true },
        });
        for (const c of ['act', 'resolve', 'offline.decide', 'unsure.keep'] as const)
          expect(hasCmd(cmds, c)).toBe(false);
        expect(JSON.stringify([state, cmds])).not.toContain(SECRET);
      }
      expect(fetchSpy).not.toHaveBeenCalled();
      for (const l of logs) expect(l).not.toHaveBeenCalled();
    },
  );
});
