import { describe, expect, it } from 'vitest';
import { deviceTag, doorbellSockets, pulseTag } from './scan-hub-support.ts';

const sock = (name: string, tags: string[]) => ({ name, tags }) as unknown as WebSocket;
const tagsOf = (s: WebSocket) => (s as unknown as { tags: string[] }).tags;
const names = (list: WebSocket[]) =>
  list.map((s) => (s as unknown as { name: string }).name).sort();

const all = [
  sock('staff-a1', [deviceTag('a1'), pulseTag('A')]),
  sock('staff-a2', [deviceTag('a2'), pulseTag('A')]),
  sock('staff-b1', [deviceTag('b1'), pulseTag('B')]),
  sock('kiosk-a', ['k1']),
  sock('screen-a1', ['a1']),
];
const state = {
  getWebSockets: (tag?: string) => (tag ? all.filter((s) => tagsOf(s).includes(tag)) : all),
  getTags: tagsOf,
} as unknown as DurableObjectState;

describe('doorbellSockets', () => {
  it('a session ring reaches only that session’s staff devices', () => {
    expect(names(doorbellSockets(state, { sessionId: 'A' }, false))).toEqual([
      'staff-a1',
      'staff-a2',
    ]);
  });

  it('a device ring reaches its own device, and its Screens only when asked', () => {
    expect(names(doorbellSockets(state, { scannerId: 'a1' }, false))).toEqual(['staff-a1']);
    expect(names(doorbellSockets(state, { scannerId: 'a1' }, true))).toEqual([
      'screen-a1',
      'staff-a1',
    ]);
  });

  it('an empty scanner id rings nobody, not every device', () => {
    expect(doorbellSockets(state, { scannerId: '' }, false)).toEqual([]);
    expect(doorbellSockets(state, { scannerId: '' }, true)).toEqual([]);
  });
});
