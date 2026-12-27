import { describe, expect, it } from 'vitest';
import type { ReaderState } from '../../../../shared/contracts/reader-bridge.ts';
import { fakeClock } from '../../machine/store.test-support.ts';
import { createBus } from '../bus.ts';
import { normalizeRead } from '../normalize.ts';
import type { RawRead } from '../types.ts';
import { type CardSession, toBytes } from './card-link.ts';
import { createReaderSource, type ReaderSlot } from './reader-source.ts';
import { residentEncounter } from './resident.ts';

const ATR = '3B8F8001804F0CA0000003060300030000000068';
const state = (over: Partial<ReaderState> = {}): ReaderState => ({
  id: 'r-00000001',
  model: 'acr1555u',
  transport: 'bluetooth',
  state: 'ready',
  active: false,
  mode: 'app',
  pinned: true,
  pinnedBy: 'device',
  passThrough: true,
  ...over,
});

function fakeSlot(over: Partial<ReaderState> = {}) {
  let st = state(over);
  const cards: Array<(c: CardSession) => void> = [];
  const states: Array<(s: ReaderState) => void> = [];
  const armed: string[] = [];
  const slot: ReaderSlot = {
    id: st.id,
    state: () => st,
    onCard: (cb) => {
      cards.push(cb);
      return () => cards.splice(cards.indexOf(cb), 1);
    },
    onState: (cb) => {
      states.push(cb);
      return () => states.splice(states.indexOf(cb), 1);
    },
    arm: (i) => armed.push(i),
  };
  return {
    slot,
    armed,
    set: (next: Partial<ReaderState>) => {
      st = { ...st, ...next };
      for (const s of [...states]) s(st);
    },
    tap(uid: string) {
      let done = 0;
      const card: CardSession = {
        atr: toBytes(ATR),
        exchange: async (apdus) => ({
          responses: [toBytes(apdus[0]?.length === 5 ? `${uid}9000` : '6A81')],
        }),
        done: () => done++,
      };
      for (const cb of [...cards]) cb(card);
      return () => done;
    },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup(settings = { use: true }, role: 'scan' | 'kiosk' = 'scan') {
  const clock = fakeClock();
  const reads: RawRead[] = [];
  const errors: string[] = [];
  const source = createReaderSource({
    clock,
    role,
    settings: () => settings,
    onError: (code) => errors.push(code),
  });
  source.start((r) => reads.push(r));
  return { clock, reads, errors, source };
}

describe('resident antenna', () => {
  const signed = {
    installation: 'host',
    antenna: 'usb',
    readerId: 'reader',
    session: 'session',
    generation: 1,
    encounter: 'one',
    intent: {
      idempotencyKey: '0193320a-e508-7000-8000-000000000001',
      actionId: 'check_in',
      expiresAt: 1_000_000,
      signature: 'a'.repeat(43),
    },
  };
  const { intent, ...scope } = signed;
  const closed = { ...scope, idempotencyKey: intent.idempotencyKey, state: 'closed' };

  it('never routes a commissioned antenna through ordinary card discovery', async () => {
    const e = setup();
    const a = fakeSlot({ transport: 'usb' });
    e.source.attach({ ...a.slot, resident: true });
    a.tap('04A1B2C3');
    await flush();
    expect(e.reads).toEqual([]);
    expect(a.armed).toEqual([]);
  });

  it('rejects stale or altered disposition and does not retry by starting a new read', async () => {
    const signal = new AbortController().signal;
    const host = {
      arm: async () => ({ ...closed, encounter: 'previous' }),
      recover: async () => closed,
      cancel: async () => ({ ...closed, state: 'approved' }),
    };
    await expect(residentEncounter(host, signed, 'arm', signal)).rejects.toThrow('changed');
    expect(await residentEncounter(host, signed, 'recover', signal)).toEqual(closed);
    await expect(residentEncounter(host, signed, 'cancel', signal)).rejects.toThrow();
  });
});
describe('createReaderSource', () => {
  it('reads each card as an nfc tag read from the reader', async () => {
    const e = setup();
    const a = fakeSlot();
    e.source.attach(a.slot);
    a.tap('04A1B2C3');
    await flush();
    expect(e.reads).toEqual([
      { method: 'nfc', tag: expect.objectContaining({ uid: '04A1B2C3', source: 'reader' }) },
    ]);
  });

  it('every ready reader reads: no active reader is needed or chosen', async () => {
    const e = setup();
    const usb = fakeSlot({ id: 'r-00000001', transport: 'usb' });
    const ble = fakeSlot({ id: 'r-00000002', active: false });
    e.source.attach(usb.slot);
    e.source.attach(ble.slot);
    usb.tap('04A1B2C3');
    ble.tap('04A1B2C4');
    await flush();
    expect(e.reads.map((r) => r.tag?.uid)).toEqual(['04A1B2C3', '04A1B2C4']);
    expect(usb.armed).toEqual([]);
  });

  it('a reconnect with the card still present does not read it again inside 2 s', async () => {
    const e = setup();
    const a = fakeSlot();
    e.source.attach(a.slot);
    a.tap('04A1B2C3');
    await flush();
    a.set({ state: 'connecting' });
    a.set({ state: 'ready' });
    e.clock.advance(1500);
    a.tap('04A1B2C3');
    await flush();
    expect(e.reads).toHaveLength(1);
  });

  it.each(['error', 'standby'] as const)(
    'a %s relink does not read the card again inside 2 s',
    async (state) => {
      const e = setup();
      const a = fakeSlot();
      e.source.attach(a.slot);
      a.tap('04A1B2C3');
      await flush();
      a.set({ state });
      a.set({ state: 'ready' });
      e.clock.advance(1500);
      a.tap('04A1B2C3');
      await flush();
      expect(e.reads).toHaveLength(1);
    },
  );

  it('removal then the same card reads again, and so does a reconnect after 2 s', async () => {
    const e = setup();
    const a = fakeSlot();
    e.source.attach(a.slot);
    a.tap('04A1B2C3');
    await flush();
    e.clock.advance(100);
    a.tap('04A1B2C3');
    await flush();
    a.set({ state: 'disconnected' });
    a.set({ state: 'ready' });
    e.clock.advance(2500);
    a.tap('04A1B2C3');
    await flush();
    expect(e.reads).toHaveLength(3);
  });

  it('a device with the reader off ignores a plugged-in reader and ends the session', async () => {
    const e = setup({ use: false });
    const a = fakeSlot();
    e.source.attach(a.slot);
    const done = a.tap('04A1B2C3');
    await flush();
    expect(e.reads).toEqual([]);
    expect(done()).toBe(1);
  });

  it('a kiosk reads only from a reader pinned in the staff menu', async () => {
    const e = setup({ use: true }, 'kiosk');
    const device = fakeSlot({ pinnedBy: 'device' });
    const menu = fakeSlot({ id: 'r-00000002', pinnedBy: 'staffMenu' });
    e.source.attach(device.slot);
    e.source.attach(menu.slot);
    device.tap('04A1B2C3');
    menu.tap('04A1B2C4');
    await flush();
    expect(e.reads.map((r) => r.tag?.uid)).toEqual(['04A1B2C4']);
  });

  it('reports a failed read by code and emits nothing', async () => {
    const e = setup();
    const a = fakeSlot();
    e.source.attach(a.slot);
    const done = a.tap('');
    await flush();
    expect(e.reads).toEqual([]);
    expect(e.errors).toEqual(['CARD_LOST']);
    expect(done()).toBe(1);
  });

  it('discards both cards when a second arrives before discovery is complete', async () => {
    const e = setup();
    const a = fakeSlot();
    e.source.attach(a.slot);
    const first = a.tap('04A1B2C3');
    const second = a.tap('04A1B2C4');
    await flush();
    expect([first(), second()]).toEqual([1, 1]);
    expect(e.errors).toEqual(['CARD_LOST']);
    expect(e.reads).toEqual([]);
    a.tap('04A1B2C3');
    await flush();
    expect(e.reads).toHaveLength(1);
  });

  it('discards a completed read if its source was cancelled mid-exchange', async () => {
    const e = setup();
    const a = fakeSlot();
    const stop = e.source.attach(a.slot);
    const done = a.tap('04A1B2C3');
    stop();
    await flush();
    expect(done()).toBe(1);
    expect(e.reads).toEqual([]);
  });

  it('stops reading after stop and after detach', async () => {
    const e = setup();
    const a = fakeSlot();
    const off = e.source.attach(a.slot);
    off();
    a.tap('04A1B2C3');
    await flush();
    expect(e.reads).toEqual([]);
  });
});

describe('one signature across built-in, reader and keyboard', () => {
  it('the same card gives t:<uid> from every source', () => {
    const sig = (tag: RawRead['tag']) => normalizeRead({ method: 'nfc', tag }, []).sig;
    const sigs = [
      sig({ uid: '04a1b2c3d4e5f6', tech: 'a', source: 'native' }),
      sig({ uid: '04A1B2C3D4E5F6', tech: 'a', source: 'reader' }),
      sig({ uid: '04a1b2c3d4e5f6', tech: 'unknown', source: 'keyboard' }),
      sig({ uid: '04A1B2C3D4E5F6', tech: 'a', source: 'webnfc' }),
    ];
    expect(new Set(sigs)).toEqual(new Set(['t:04a1b2c3d4e5f6']));
  });

  it('the bus stamps every source the same signature', () => {
    const sigs: string[] = [];
    const bus = createBus({
      dispatch: (ev) => ev.type === 'read' && sigs.push(ev.input.sig),
      clock: { now: () => 0 },
      ids: { id: () => 'x' },
      origins: [],
    });
    bus.emit({ method: 'nfc', tag: { uid: '04a1b2c3', tech: 'a', source: 'native' } });
    bus.emit({ method: 'nfc', tag: { uid: '04A1B2C3', tech: 'unknown', source: 'keyboard' } });
    expect(new Set(sigs).size).toBe(1);
  });
});
