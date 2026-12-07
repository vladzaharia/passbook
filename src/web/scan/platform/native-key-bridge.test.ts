import { describe, expect, it, vi } from 'vitest';
import { createNativeKeyBridge } from './native-key-bridge.ts';

const ALL = ['tagProgram', 'tagHold', 'tagBlankLift'];
const TAG = { tech: 'isodep', uid: '04aabbccddee80', source: 'native' };

function rig(features: string[] = ALL, ready = true) {
  const sent: Record<string, unknown>[] = [];
  const timers: { fn: () => void; ms: number }[] = [];
  const keys = createNativeKeyBridge({
    send: (op) => sent.push(op),
    transportReady: () => ready,
    setTimeout: (fn, ms) => timers.push({ fn, ms }) && timers.length,
    clearTimeout: () => {},
  });
  keys.setFeatures(features);
  const last = () => sent[sent.length - 1] as Record<string, unknown>;
  const reply = (event: Record<string, unknown>) => keys.handle({ id: last().id, ...event });
  return { keys, sent, timers, last, reply };
}
const tick = () => new Promise((r) => setTimeout(r, 0));

async function opened(r: ReturnType<typeof rig>) {
  const b = r.keys.bridge('builtin');
  if (!b) throw new Error('no bridge');
  const p = b.open({ signal: new AbortController().signal });
  r.reply({ event: 'tagSession', session: 's1', tag: TAG });
  expect(await p).toEqual({ type: 'tag', session: 's1', uid: '04AABBCCDDEE80' });
  return b;
}

describe('createNativeKeyBridge capability gate', () => {
  it('is off without tagBlankLift, tagProgram or tagHold', () => {
    for (const drop of ALL) {
      const r = rig(ALL.filter((f) => f !== drop));
      expect(r.keys.bridge('builtin')).toBeNull();
    }
    expect(rig([]).keys.bridge('usb')).toBeNull();
  });
  it('is off when the transport has no source', () => {
    expect(rig(ALL, false).keys.bridge('builtin')).toBeNull();
    expect(rig(ALL, false).keys.bridge('usb')).toBeNull();
  });
  it('is on for built-in and USB when listed', () => {
    expect(rig().keys.bridge('builtin')?.transport).toBe('builtin');
    expect(rig().keys.bridge('usb')?.transport).toBe('usb');
  });
});

describe('open', () => {
  it('opens a read session and answers the tag', async () => {
    const r = rig();
    await opened(r);
    expect(r.sent[0]).toMatchObject({ op: 'tagSession', intent: 'read' });
  });
  it('answers aborted when the caller aborts, and tells the shell', async () => {
    const r = rig();
    const ac = new AbortController();
    const p = r.keys.bridge('builtin')?.open({ signal: ac.signal });
    ac.abort();
    expect(await p).toEqual({ type: 'aborted' });
    expect(r.last()).toMatchObject({ op: 'tagCancel' });
  });
  it('answers timeout on a shell timeout, no answer, an odd event or a tag without an id', async () => {
    const a = rig();
    const pa = a.keys.bridge('builtin')?.open({ signal: new AbortController().signal });
    a.reply({ event: 'timeout' });
    expect(await pa).toEqual({ type: 'timeout' });
    const b = rig();
    const pb = b.keys.bridge('builtin')?.open({ signal: new AbortController().signal });
    b.timers[0]?.fn();
    expect(await pb).toEqual({ type: 'timeout' });
    const c = rig();
    const pc = c.keys.bridge('builtin')?.open({ signal: new AbortController().signal });
    c.reply({ event: 'scan', value: 'x' });
    expect(await pc).toEqual({ type: 'timeout' });
    const d = rig();
    const pd = d.keys.bridge('builtin')?.open({ signal: new AbortController().signal });
    d.reply({
      event: 'tagSession',
      session: 's9',
      tag: { tech: 'isodep', source: 'native', ndef: { type: 'U', value: 'https://x.test/t' } },
    });
    expect(await pd).toEqual({ type: 'timeout' });
    expect(d.last()).toMatchObject({ op: 'tagSessionEnd', session: 's9' });
  });
});

describe('hold', () => {
  it('sends the claim only: no bind, challenge or part 2 hash', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.hold('s1', 'h1', 123);
    expect(r.last()).toEqual({
      op: 'tagSessionHold',
      id: r.last().id,
      session: 's1',
      hold: 'h1',
      expiresAt: 123,
      intent: 'program',
    });
    r.reply({
      event: 'tagSessionHold',
      session: 's1',
      intent: 'program',
      lock: 'none',
      expiresAt: 5,
    });
    expect(await p).toEqual({ type: 'ok', value: true });
  });
  it.each([
    'HOLD_UNVERIFIED',
    'HOLD_UID_MISMATCH',
    'HOLD_INTENT_MISMATCH',
    'HOLD_EXPIRED',
    'SESSION_NOT_READ',
  ])('maps tagHoldFailed %s to a refusal', async (code) => {
    const r = rig();
    const b = await opened(r);
    const p = b.hold('s1', 'h1', 1);
    r.reply({ event: 'tagHoldFailed', session: 's1', code });
    expect(await p).toEqual({ type: 'refused', code });
  });
  it('treats an unknown hold code, an unknown event and a wrong session as a refusal', async () => {
    for (const ev of [
      { event: 'tagHoldFailed', session: 's1', code: 'WHATEVER' },
      { event: 'tagWritten', session: 's1', tag: TAG },
      { event: 'tagSessionHold', session: 'other', intent: 'program' },
    ]) {
      const r = rig();
      const b = await opened(r);
      const p = b.hold('s1', 'h1', 1);
      r.reply(ev);
      expect(await p).toEqual({ type: 'refused', code: 'HOLD_UNVERIFIED' });
    }
  });
  it('treats no answer as a refusal and tagLost as a lost tag', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.hold('s1', 'h1', 1);
    r.timers[r.timers.length - 1]?.fn();
    expect(await p).toEqual({ type: 'lost' });
    const q = b.hold('s1', 'h1', 1);
    r.keys.handle({ event: 'tagLost', session: 's1' });
    expect(await q).toEqual({ type: 'lost' });
  });
});

describe('apdu', () => {
  it('answers the responses in order', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.apdu('s1', ['aa', 'bb']);
    expect(r.last()).toMatchObject({ op: 'apdu', session: 's1', apdus: ['aa', 'bb'] });
    r.reply({ event: 'apdu', session: 's1', responses: ['9100', '9100'] });
    expect(await p).toEqual({ type: 'ok', value: ['9100', '9100'] });
  });
  it('maps APDU_REFUSED to a relay failure and HOLD_EXPIRED to a refusal', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.apdu('s1', ['aa']);
    r.reply({ event: 'apdu', session: 's1', responses: [], refused: 'APDU_REFUSED' });
    expect(await p).toEqual({ type: 'relay' });
    const q = b.apdu('s1', ['aa']);
    r.reply({ event: 'apdu', session: 's1', responses: [], refused: 'HOLD_EXPIRED' });
    expect(await q).toEqual({ type: 'refused', code: 'HOLD_EXPIRED' });
  });
  it('keeps the partial responses of a short batch', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.apdu('s1', ['aa', 'bb', 'cc']);
    r.reply({ event: 'apdu', session: 's1', responses: ['9100'] });
    expect(await p).toEqual({ type: 'lost', partial: ['9100'] });
  });
  it('a tagLost after the partial answer is not mistaken for an answer', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.apdu('s1', ['aa', 'bb']);
    r.reply({ event: 'apdu', session: 's1', responses: ['9100'] });
    expect(await p).toEqual({ type: 'lost', partial: ['9100'] });
    expect(r.keys.handle({ event: 'tagLost', session: 's1' })).toBe(false);
  });
  it('a refusal answered as tagHoldFailed, then tagLost, ends as the refusal', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.apdu('s1', ['aa']);
    r.reply({ event: 'tagHoldFailed', session: 's1', code: 'HOLD_UNVERIFIED' });
    r.keys.handle({ event: 'tagLost', session: 's1' });
    expect(await p).toEqual({ type: 'refused', code: 'HOLD_UNVERIFIED' });
  });
  it('treats a malformed or unknown answer as a refusal, never ok', async () => {
    for (const ev of [
      { event: 'apdu', session: 's1', responses: 'no' },
      { event: 'apdu', session: 's1', responses: ['zz'] },
      { event: 'tagWritten', session: 's1', tag: TAG },
      { event: 'apdu', session: 'other', responses: ['9100'] },
    ]) {
      const r = rig();
      const b = await opened(r);
      const p = b.apdu('s1', ['aa']);
      r.reply(ev);
      expect(await p).toEqual({ type: 'refused', code: 'HOLD_UNVERIFIED' });
    }
  });
  it('treats no answer as a lost tag', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.apdu('s1', ['aa']);
    r.timers[r.timers.length - 1]?.fn();
    expect(await p).toEqual({ type: 'lost' });
  });
});

describe('readBack and end', () => {
  it('ends the program session, reads a fresh tap and ends it', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.readBack('s1');
    await tick();
    expect(r.sent.some((o) => o.op === 'tagSessionEnd' && o.session === 's1')).toBe(true);
    r.reply({
      event: 'tagSession',
      session: 's2',
      tag: { ...TAG, ndef: { type: 'U', value: 'https://x.test/t' } },
    });
    expect(await p).toMatchObject({ type: 'ok', value: { uid: TAG.uid } });
    expect(r.last()).toMatchObject({ op: 'tagSessionEnd', session: 's2' });
  });
  it('is lost when the tap times out', async () => {
    const r = rig();
    const b = await opened(r);
    const p = b.readBack('s1');
    r.reply({ event: 'timeout' });
    expect(await p).toEqual({ type: 'lost' });
  });
  it('end sends tagSessionEnd', async () => {
    const r = rig();
    const b = await opened(r);
    b.end('s1');
    expect(r.last()).toEqual({ op: 'tagSessionEnd', session: 's1' });
  });
});

describe('handle', () => {
  it('leaves messages it did not ask for, and reset ends waiting ops', async () => {
    const r = rig();
    expect(r.keys.handle({ event: 'scan', id: 'x' })).toBe(false);
    expect(r.keys.handle({ event: 'apdu', id: 'key-99', session: 's' })).toBe(false);
    const b = await opened(r);
    const p = b.apdu('s1', ['aa']);
    r.keys.reset();
    expect(await p).toEqual({ type: 'lost' });
  });
  it('logs no frame or answer', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = rig();
    const b = await opened(r);
    const p = b.apdu('s1', ['9071000002000000']);
    r.keys.handle({ id: r.last().id });
    await p;
    for (const [m] of log.mock.calls) expect(String(m)).not.toMatch(/9071|9100/);
    log.mockRestore();
  });
});
