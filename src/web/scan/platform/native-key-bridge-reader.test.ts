import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createReaderKeyBridge } from './native-key-bridge-reader.ts';

const readTagMock = vi.hoisted(() => vi.fn());
vi.mock('../input/reader/read-tag.ts', () => ({
  readTag: readTagMock,
  isCompleteRead: (t: { incomplete?: boolean }) => t.incomplete !== true,
}));

const READER = 'r-00000001';
const UID = '04AABBCCDDEE80';
const URL_TAG = {
  uid: '04aabbccddee80',
  tech: 'ntag424',
  ndef: { type: 'U', value: 'https://x.test/t' },
};

function rig() {
  const sent: Array<Record<string, unknown>> = [];
  const timers: Array<{ fn: () => void; ms: number; live: boolean }> = [];
  const k = createReaderKeyBridge({
    send: (op) => sent.push(op),
    reader: () => READER,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms, live: true });
      return timers.length - 1;
    },
    clearTimeout: (h) => {
      const t = timers[h as number];
      if (t) t.live = false;
    },
  });
  const bridge = k.bridge();
  if (!bridge) throw new Error('no bridge');
  const last = () => sent[sent.length - 1] as Record<string, unknown>;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const reply = (e: Record<string, unknown>) => k.handle(e);
  /** Opens: a card, then the UID answer. */
  const opened = async () => {
    const p = bridge.open({ signal: new AbortController().signal });
    reply({ event: 'readerCard', reader: READER, session: 'c1', atr: '3B8F' });
    await tick();
    reply({ event: 'readerApdu', id: last().id, session: 'c1', responses: [`${UID}9000`] });
    expect(await p).toEqual({ type: 'tag', session: 'c1', uid: UID });
  };
  return { k, bridge, sent, timers, last, tick, reply, opened };
}

beforeEach(() => readTagMock.mockReset());

describe('usb key bridge', () => {
  it('opens, holds, relays and reads back on the reader ops', async () => {
    const r = rig();
    await r.opened();
    expect(r.last()).toMatchObject({ op: 'readerApdu', session: 'c1', apdus: ['FFCA000000'] });
    const h = r.bridge.hold('c1', 'hold-1', 123);
    expect(r.last()).toEqual({
      op: 'readerArm',
      reader: READER,
      intent: 'program',
      hold: 'hold-1',
      expiresAt: 123,
      session: 'c1',
    });
    r.reply({
      event: 'readerHold',
      reader: READER,
      intent: 'program',
      session: 'c1',
      lock: 'none',
      expiresAt: 123,
    });
    expect(await h).toEqual({ type: 'ok', value: true });
    const a = r.bridge.apdu('c1', ['aa']);
    r.reply({ event: 'readerApdu', id: r.last().id, session: 'c1', responses: ['9100'] });
    expect(await a).toEqual({ type: 'ok', value: ['9100'] });
    readTagMock.mockResolvedValue(URL_TAG);
    const b = r.bridge.readBack('c1', new AbortController().signal);
    expect(r.last()).toEqual({ op: 'readerCardDone', session: 'c1' });
    r.reply({ event: 'readerCard', reader: READER, session: 'c2', atr: '3B8F' });
    expect(await b).toMatchObject({ type: 'ok', value: { ndef: { type: 'U' } } });
  });

  it('is lost when the read-back has no URL, and ends that card', async () => {
    const r = rig();
    await r.opened();
    readTagMock.mockResolvedValue({ ...URL_TAG, ndef: undefined });
    const b = r.bridge.readBack('c1', new AbortController().signal);
    r.reply({ event: 'readerCard', reader: READER, session: 'c2', atr: '3B8F' });
    expect(await b).toEqual({ type: 'lost' });
  });

  it.each([
    'HOLD_UNVERIFIED',
    'HOLD_UID_MISMATCH',
    'HOLD_INTENT_MISMATCH',
    'HOLD_EXPIRED',
    'SESSION_NOT_READ',
  ])('refuses on readerHoldFailed %s', async (code) => {
    const r = rig();
    await r.opened();
    const h = r.bridge.hold('c1', 'hold-1', 123);
    r.reply({ event: 'readerHoldFailed', reader: READER, session: 'c1', code });
    expect(await h).toEqual({ type: 'refused', code });
  });

  it('is lost when the card goes during a hold or a relay', async () => {
    const r = rig();
    await r.opened();
    const h = r.bridge.hold('c1', 'hold-1', 123);
    r.reply({ event: 'readerCardGone', reader: READER, session: 'c1' });
    expect(await h).toEqual({ type: 'lost' });
    const a = r.bridge.apdu('c1', ['aa']);
    r.reply({ event: 'readerCardGone', reader: READER, session: 'c1' });
    expect(await a).toEqual({ type: 'lost' });
  });

  it.each(['CARD_LOST', 'READER_DISCONNECTED'] as const)(
    'is lost on a %s code, keeping the partial',
    async (code) => {
      const r = rig();
      await r.opened();
      const a = r.bridge.apdu('c1', ['aa', 'bb']);
      r.reply({ event: 'readerApdu', id: r.last().id, session: 'c1', responses: ['9100'], code });
      expect(await a).toEqual({ type: 'lost', partial: ['9100'] });
    },
  );

  it('maps APDU_REFUSED to a relay failure and HOLD_EXPIRED to a refusal', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa']);
    r.reply({
      event: 'readerApdu',
      id: r.last().id,
      session: 'c1',
      responses: [],
      refused: 'APDU_REFUSED',
    });
    expect(await a).toEqual({ type: 'relay' });
    const b = r.bridge.apdu('c1', ['aa']);
    r.reply({
      event: 'readerApdu',
      id: r.last().id,
      session: 'c1',
      responses: [],
      refused: 'HOLD_EXPIRED',
    });
    expect(await b).toEqual({ type: 'refused', code: 'HOLD_EXPIRED' });
  });

  it('maps a reader error to lost, relay or a refusal', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa']);
    r.reply({ event: 'readerError', reader: READER, code: 'READER_DISCONNECTED' });
    expect(await a).toEqual({ type: 'lost' });
    const b = r.bridge.apdu('c1', ['aa']);
    r.reply({ event: 'readerError', reader: READER, code: 'APDU_REFUSED' });
    expect(await b).toEqual({ type: 'relay' });
    const c = r.bridge.hold('c1', 'h', 1);
    r.reply({ event: 'readerError', reader: READER, code: 'READER_UNSUPPORTED' });
    expect(await c).toEqual({ type: 'refused', code: 'HOLD_UNVERIFIED' });
  });

  it('is lost when an op gets no answer in time', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa']);
    r.timers
      .filter((t) => t.live)
      .at(-1)
      ?.fn();
    expect(await a).toEqual({ type: 'lost' });
  });

  it('a short batch ending in an error status word is the tag answer', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa', 'bb']);
    r.reply({ event: 'readerApdu', id: r.last().id, session: 'c1', responses: ['9100', '91AE'] });
    expect(await a).toEqual({ type: 'ok', value: ['9100', '91AE'] });
  });

  it('leaves other readers events and unrelated ones to the reader slots', async () => {
    const r = rig();
    const p = r.bridge.open({ signal: new AbortController().signal });
    expect(r.reply({ event: 'readerCard', reader: 'r-other', session: 'x', atr: '3B' })).toBe(
      false,
    );
    expect(r.reply({ event: 'tagLost', session: 'x' })).toBe(false);
    r.k.reset();
    expect(await p).toEqual({ type: 'aborted' });
  });

  it('aborts before a card by dropping the arm, and ends a card that came after', async () => {
    const r = rig();
    const ac = new AbortController();
    const p = r.bridge.open({ signal: ac.signal });
    ac.abort();
    expect(await p).toEqual({ type: 'aborted' });
    expect(r.sent).toContainEqual({ op: 'readerArm', reader: READER, intent: 'read' });
    expect(r.sent.some((o) => o.op === 'tagCancel')).toBe(false);
  });

  it('aborts with a card present by ending its session', async () => {
    const r = rig();
    const ac = new AbortController();
    const p = r.bridge.open({ signal: ac.signal });
    r.reply({ event: 'readerCard', reader: READER, session: 'c1', atr: '3B8F' });
    await r.tick();
    ac.abort();
    r.reply({ event: 'readerCardGone', reader: READER, session: 'c1' });
    expect(await p).toEqual({ type: 'timeout' });
    expect(r.sent).toContainEqual({ op: 'readerCardDone', session: 'c1' });
  });

  it('ends a session whose UID answer is bad', async () => {
    const r = rig();
    const p = r.bridge.open({ signal: new AbortController().signal });
    r.reply({ event: 'readerCard', reader: READER, session: 'c1', atr: '3B8F' });
    await r.tick();
    r.reply({ event: 'readerApdu', id: r.last().id, session: 'c1', responses: ['6A82'] });
    expect(await p).toEqual({ type: 'timeout' });
    expect(r.last()).toEqual({ op: 'readerCardDone', session: 'c1' });
  });

  it('ignores a late answer after the abort', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa']);
    const id = r.last().id;
    r.k.reset();
    expect(await a).toEqual({ type: 'lost' });
    expect(r.reply({ event: 'readerApdu', id, session: 'c1', responses: ['9100'] })).toBe(false);
  });

  it('cancels a read-back wait with the job signal, dropping the arm', async () => {
    const r = rig();
    await r.opened();
    const ac = new AbortController();
    const b = r.bridge.readBack('c1', ac.signal);
    ac.abort();
    expect(await b).toEqual({ type: 'lost' });
    expect(r.sent).toContainEqual({ op: 'readerArm', reader: READER, intent: 'read' });
    expect(readTagMock).not.toHaveBeenCalled();
  });

  it('sends readerCardDone once per session', async () => {
    const r = rig();
    await r.opened();
    r.bridge.end('c1');
    r.bridge.end('c1');
    expect(r.sent.filter((o) => o.op === 'readerCardDone')).toHaveLength(1);
  });

  it('has no bridge without a reader', () => {
    const k = createReaderKeyBridge({
      send: () => {},
      reader: () => null,
      setTimeout: () => 0,
      clearTimeout: () => {},
    });
    expect(k.bridge()).toBeNull();
  });

  it('re-fetches the bind with the same hold and session', async () => {
    const r = rig();
    await r.opened();
    const held = {
      event: 'readerHold',
      reader: READER,
      intent: 'program',
      session: 'c1',
      lock: 'none',
      expiresAt: 123,
    };
    const first = r.bridge.hold('c1', 'hold-1', 123);
    const armA = r.last();
    r.reply(held);
    await first;
    const again = r.bridge.hold('c1', 'hold-1', 123);
    expect(r.last()).toEqual(armA);
    r.reply(held);
    expect(await again).toEqual({ type: 'ok', value: true });
  });

  it('fails closed when the hold expires mid-script', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa', 'bb']);
    r.reply({
      event: 'readerApdu',
      id: r.last().id,
      session: 'c1',
      responses: ['9100'],
      refused: 'HOLD_EXPIRED',
    });
    expect(await a).toEqual({ type: 'refused', code: 'HOLD_EXPIRED', partial: ['9100'] });
    const h = r.bridge.hold('c1', 'hold-1', 123);
    r.reply({
      event: 'readerHoldFailed',
      reader: READER,
      session: 'c1',
      code: 'HOLD_EXPIRED',
    });
    expect(await h).toEqual({ type: 'refused', code: 'HOLD_EXPIRED' });
  });

  it('ignores an apdu reply for another session', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa']);
    expect(
      r.reply({ event: 'readerApdu', id: r.last().id, session: 'c9', responses: ['9100'] }),
    ).toBe(false);
    r.reply({ event: 'readerApdu', id: r.last().id, session: 'c1', responses: ['9100'] });
    expect(await a).toEqual({ type: 'ok', value: ['9100'] });
  });

  it('ignores an error for an unrelated op id', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa']);
    expect(
      r.reply({ event: 'readerError', id: 'other-1', reader: READER, code: 'CARD_LOST' }),
    ).toBe(false);
    r.reply({ event: 'readerApdu', id: r.last().id, session: 'c1', responses: ['9100'] });
    expect(await a).toEqual({ type: 'ok', value: ['9100'] });
  });

  it('fails the earlier waiter closed when a second wait starts', async () => {
    const r = rig();
    await r.opened();
    const a = r.bridge.apdu('c1', ['aa']);
    const b = r.bridge.apdu('c1', ['bb']);
    expect(await a).toEqual({ type: 'lost' });
    r.reply({ event: 'readerApdu', id: r.last().id, session: 'c1', responses: ['9100'] });
    expect(await b).toEqual({ type: 'ok', value: ['9100'] });
  });

  it('treats an incomplete read-back as lost', async () => {
    const r = rig();
    await r.opened();
    readTagMock.mockResolvedValue({ ...URL_TAG, incomplete: true });
    const b = r.bridge.readBack('c1', new AbortController().signal);
    r.reply({ event: 'readerCard', reader: READER, session: 'c2', atr: '3B8F' });
    expect(await b).toEqual({ type: 'lost' });
  });
});
