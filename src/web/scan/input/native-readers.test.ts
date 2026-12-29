import { afterEach, describe, expect, it, vi } from 'vitest';
import vectors from '../../../../test/vectors/tag-record-read.json';
import { TagReadSchema } from '../../../shared/contracts/nfc-tag-read.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import type { ReaderState } from '../../../shared/contracts/reader-bridge.ts';
import { resetPageShell } from '../platform/page-shell.ts';
import { createNativeReaders } from './native-readers.ts';
import { createReaderSource } from './reader/reader-source.ts';

afterEach(resetPageShell);

const ATR_A = '3B8F8001804F0CA0000003060300030000000068'; // part 3 ATR, card name 0003 (Ultralight)
const reader = (extra: Partial<ReaderState> = {}): ReaderState => ({
  id: 'r-0123abcd',
  model: 'acr1555u',
  transport: 'usb',
  state: 'ready',
  active: false,
  mode: 'app',
  pinned: true,
  pinnedBy: 'device',
  passThrough: true,
  ...extra,
});

function setup(opts: { role?: 'scan' | 'kiosk'; use?: boolean; now?: number } = {}) {
  const sent: Record<string, unknown>[] = [];
  const reads: { tag: TagRead; reader: string }[] = [];
  const errors: unknown[] = [];
  const timers: { fn: () => void; ms: number; live: boolean }[] = [];
  const state = { now: opts.now ?? 1_000_000 };
  const armedCards: unknown[] = [];
  const source = createReaderSource({
    clock: { now: () => state.now },
    role: opts.role ?? 'scan',
    settings: () => ({ use: opts.use ?? true }),
  });
  source.start((raw) => {
    if (raw.tag) reads.push({ tag: raw.tag, reader: '' });
  });
  const r = createNativeReaders({
    send: (op) => sent.push(op),
    now: () => state.now,
    role: () => opts.role ?? 'scan',
    use: () => opts.use ?? true,
    attach: source.attach,
    armedCard: (rd, intent, card) => armedCards.push({ rd, intent, card }),
    onError: (e) => errors.push(e),
    setTimeout: (fn, ms) => {
      const t = { fn, ms, live: true };
      timers.push(t);
      return t;
    },
    clearTimeout: (h) => {
      (h as { live: boolean }).live = false;
    },
  });
  r.setFeatures(['nfcReaders']);
  const ev = (e: object) => r.handle({ version: 2, ...e });
  const flush = () => new Promise((res) => setTimeout(res, 0));
  /** Answers each readerApdu the shell sent with `answer(apdu)` (one APDU per op). */
  const serve = async (answer: (apdu: string) => string | null, session: string) => {
    let done = 0;
    for (let i = 0; i < 40; i++) {
      await flush();
      const ops = sent.filter((o) => o.op === 'readerApdu');
      for (; done < ops.length; done++) {
        const op = ops[done] as { id: string; apdus: string[] };
        const responses = op.apdus.map((a) => answer(a.toUpperCase()));
        if (responses.includes(null))
          ev({ event: 'readerCardGone', reader: 'r-0123abcd', session });
        else ev({ event: 'readerApdu', id: op.id, session, responses });
      }
    }
  };
  return { r, sent, reads, errors, timers, state, ev, serve, armedCards, flush };
}

const type2 = (apdu: string): string | null => {
  if (apdu === 'FFCA000000') return '04A1B2C3D4E5F69000';
  if (apdu.startsWith('FFB00003')) return 'E11006000000000000000000000000009000';
  if (apdu.startsWith('FFB00004')) return '0307D1010355016578616D706C652E639000';
  return '6A81';
};

describe('native readers', () => {
  it('ignores everything without the feature', () => {
    const s = setup();
    s.r.setFeatures(['scanAck']);
    expect(s.ev({ event: 'readers', readers: [reader()] })).toBe(true);
    expect(s.r.readers()).toEqual([]);
    expect(s.r.armWrite('r-0123abcd', 'h1', s.state.now + 1000)).toBe(false);
    expect(s.sent).toEqual([]);
  });

  it('does not consume other events', () => {
    expect(setup().ev({ event: 'scan' })).toBe(false);
  });

  it('attaches one slot per reader and reports external readiness', () => {
    const s = setup();
    expect(s.r.externalReady()).toBe(false);
    s.ev({ event: 'readers', readers: [reader()] });
    expect(s.r.externalReady()).toBe(true);
    s.ev({ event: 'readers', readers: [reader({ state: 'standby' })] });
    expect(s.r.externalReady()).toBe(false);
    const k = setup({ role: 'kiosk' });
    k.ev({ event: 'readers', readers: [reader()] });
    expect(k.r.externalReady()).toBe(false);
  });

  it('keeps the readers list, drops unknown fields', () => {
    const s = setup();
    const seen = vi.fn();
    s.ev({ event: 'readers', readers: [{ ...reader(), serial: 'SECRET' }] });
    expect(s.r.readers()).toHaveLength(1);
    expect(s.r.readers()[0]).not.toHaveProperty('serial');
    seen();
  });

  it('reads a Type 2 card through readTag and gives a reader read', async () => {
    const s = setup();
    s.ev({ event: 'readers', readers: [reader()] });
    s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 's1', atr: ATR_A });
    await s.serve(type2, 's1');
    expect(s.reads).toHaveLength(1);
    expect(s.reads[0]?.tag.uid).toBe('04A1B2C3D4E5F6');
    expect(s.reads[0]?.tag.source).toBe('reader');
    expect(s.sent.some((o) => o.op === 'readerCardDone' && o.session === 's1')).toBe(true);
  });

  it.each([true, false])(
    'keeps the NTAG213 evidence on the negotiated USB slot only (%s)',
    async (requested) => {
      const s = setup();
      const row = vectors.find((v) => v.name === 'record 1' && v.location === 'type2');
      if (!row?.payload) throw new Error('Missing compact Type 2 vector');
      // Lock control TLV, NDEF TLV, 136-byte message, terminator.
      const image = Buffer.from(`0103A00C340388${row.hex}FE`, 'hex');
      expect(image.byteLength).toBe(144);
      s.ev({
        event: 'readers',
        readers: [
          reader({
            pinned: false,
            passThrough: false,
            ...(requested ? { recordReads: ['tagReadRecord'] } : {}),
          }),
        ],
      });
      s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'usb1', atr: ATR_A });
      await s.serve((apdu) => {
        if (apdu === 'FFCA000000') return '04A1B2C3D4E5F69000';
        if (apdu === 'FFB0000010') return `${'00'.repeat(12)}E11012009000`;
        if (!/^FFB000[0-9A-F]{2}10$/.test(apdu)) throw new Error('Unexpected command');
        const start = (Number.parseInt(apdu.slice(6, 8), 16) - 4) * 4;
        return `${image
          .subarray(start, start + 16)
          .toString('hex')
          .toUpperCase()}9000`;
      }, 'usb1');
      expect(s.errors).toEqual([]);
      expect(s.reads).toHaveLength(1);
      const read = TagReadSchema.parse(s.reads[0]?.tag);
      expect(read.ndef?.value).toBe('https://passbook.mobile/t/abcdefghijklmnopqrstuv');
      if (requested) {
        expect(read.incomplete).toBeUndefined();
        expect(read.record).toEqual({
          location: 'type2',
          state: 'present',
          bytes: Buffer.from(row.payload, 'hex').toString('base64url'),
        });
      } else {
        expect(read.incomplete).toBe(true);
        expect(read.record).toBeUndefined();
      }
      expect(s.sent.filter((op) => op.op === 'readerCardDone')).toHaveLength(1);
    },
  );

  it('reads a Type 4 card (UID and NDEF URL)', async () => {
    const s = setup();
    s.ev({ event: 'readers', readers: [reader()] });
    const url = Buffer.from('04example.com/x');
    const rec = Buffer.concat([Buffer.from([0xd1, 0x01, url.length, 0x55]), url]);
    const file = Buffer.concat([Buffer.from([0x00, rec.length]), rec])
      .toString('hex')
      .toUpperCase();
    const cc = '000F20003B00340406E10400FF0000';
    s.ev({
      event: 'readerCard',
      reader: 'r-0123abcd',
      session: 's2',
      atr: '3B8180018080',
    });
    await s.serve((a) => {
      if (a === 'FFCA000000') return '04A1B2C3D4E5F69000';
      if (a.startsWith('00A4')) return '9000';
      if (a.startsWith('00B000000F')) return `${cc}9000`;
      if (a.startsWith('00B00000')) return `${file.slice(0, 4)}9000`;
      if (a.startsWith('00B0')) {
        const offset = Number.parseInt(a.slice(4, 8), 16) * 2;
        const length = Number.parseInt(a.slice(8), 16) * 2;
        return `${file.slice(offset, offset + length)}9000`;
      }
      return '6A82';
    }, 's2');
    expect(s.reads[0]?.tag.uid).toBe('04A1B2C3D4E5F6');
    expect(s.reads[0]?.tag.tech).toBe('isodep');
  });

  it('keeps a 424 SUN URL as the NDEF value', async () => {
    const s = setup();
    s.ev({ event: 'readers', readers: [reader()] });
    const sun = 'a.example/t?u=04A1B2C3D4E5F6&c=AABBCCDDEEFF0011&m=0011223344556677';
    const url = Buffer.from(`04${sun}`.replace('04', '\u0004'), 'latin1');
    const rec = Buffer.concat([Buffer.from([0xd1, 0x01, url.length, 0x55]), url]);
    const file = Buffer.concat([Buffer.from([0x00, rec.length]), rec])
      .toString('hex')
      .toUpperCase();
    s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 's3', atr: '3B8180018080' });
    await s.serve((a) => {
      if (a === 'FFCA000000') return '04A1B2C3D4E5F69000';
      if (a.startsWith('00A4')) return '9000';
      if (a.startsWith('00B000000F')) return '000F20003B00340406E10400FF00009000';
      if (a.startsWith('00B00000')) return `${file.slice(0, 4)}9000`;
      if (a.startsWith('00B0')) {
        const offset = Number.parseInt(a.slice(4, 8), 16) * 2;
        const length = Number.parseInt(a.slice(8), 16) * 2;
        return `${file.slice(offset, offset + length)}9000`;
      }
      return '6A82';
    }, 's3');
    expect(s.reads[0]?.tag.ndef?.value).toContain('u=04A1B2C3D4E5F6');
  });

  it('ends a read whose card left mid-read with the UID so far, or CARD_LOST', async () => {
    const s = setup();
    s.ev({ event: 'readers', readers: [reader()] });
    s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'g1', atr: ATR_A });
    await s.serve((a) => (a === 'FFCA000000' ? '04A1B2C3D4E5F69000' : null), 'g1');
    expect(s.reads[0]?.tag.incomplete).toBe(true);
    const t = setup();
    t.ev({ event: 'readers', readers: [reader()] });
    t.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'g2', atr: ATR_A });
    await t.serve(() => null, 'g2');
    expect(t.reads).toEqual([]);
  });

  it('takes an exchange event only for a session it opened, so a newer reader cannot swallow it', () => {
    const s = setup();
    s.ev({ event: 'readers', readers: [reader()] });
    s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 's1', atr: ATR_A });
    expect(s.ev({ event: 'readerCardGone', reader: 'r-0123abcd', session: 'other' })).toBe(false);
    expect(s.ev({ event: 'readerApdu', id: 'q', session: 'other', responses: [] })).toBe(false);
    expect(s.ev({ event: 'readerCardGone', reader: 'r-0123abcd', session: 's1' })).toBe(true);
  });

  it('turns a readerApdu error code and a timeout into a lost card', async () => {
    const s = setup();
    s.ev({ event: 'readers', readers: [reader()] });
    s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'd1', atr: ATR_A });
    await s.flush();
    const op = s.sent.find((o) => o.op === 'readerApdu') as { id: string };
    s.ev({
      event: 'readerApdu',
      id: op.id,
      session: 'd1',
      responses: [],
      code: 'READER_DISCONNECTED',
    });
    await s.flush();
    expect(s.reads).toEqual([]);
    const t = setup();
    t.ev({ event: 'readers', readers: [reader()] });
    t.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'd2', atr: ATR_A });
    await t.flush();
    for (const x of t.timers.filter((y) => y.live && y.ms === 2500)) x.fn();
    await t.flush();
    expect(t.reads).toEqual([]);
    expect(t.sent.some((o) => o.op === 'readerCardDone')).toBe(true);
  });

  it('ends a session the page never finishes after 10 s', async () => {
    const s = setup();
    s.ev({ event: 'readers', readers: [reader()] });
    s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'w1', atr: ATR_A });
    await s.flush();
    for (const x of s.timers.filter((y) => y.live && y.ms === 10_000)) x.fn();
    expect(s.sent.some((o) => o.op === 'readerCardDone' && o.session === 'w1')).toBe(true);
  });

  describe('which readers read', () => {
    const cardOn = async (s: ReturnType<typeof setup>) => {
      s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'k1', atr: ATR_A });
      await s.serve(type2, 'k1');
    };
    it('use:false ignores all readers and releases the card', async () => {
      const s = setup({ use: false });
      s.ev({ event: 'readers', readers: [reader()] });
      await cardOn(s);
      expect(s.reads).toEqual([]);
      expect(s.sent.filter((o) => o.op === 'readerApdu')).toEqual([]);
      expect(s.sent.some((o) => o.op === 'readerCardDone')).toBe(true);
    });
    it('a kiosk ignores a reader not pinned from the staff menu', async () => {
      const s = setup({ role: 'kiosk' });
      s.ev({ event: 'readers', readers: [reader()] });
      await cardOn(s);
      expect(s.reads).toEqual([]);
      const t = setup({ role: 'kiosk' });
      t.ev({ event: 'readers', readers: [reader({ pinnedBy: 'staffMenu' })] });
      await cardOn(t);
      expect(t.reads).toHaveLength(1);
    });
    it('ignores a card from an unknown reader, a keyboard-mode reader, one not ready', async () => {
      for (const list of [[], [reader({ mode: 'keyboard' })], [reader({ state: 'standby' })]]) {
        const s = setup();
        s.ev({ event: 'readers', readers: list });
        await cardOn(s);
        expect(s.reads).toEqual([]);
      }
    });
    it('a reader dropped from the list ends its session', async () => {
      const s = setup();
      s.ev({ event: 'readers', readers: [reader()] });
      s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'k2', atr: ATR_A });
      await s.flush();
      s.ev({ event: 'readers', readers: [] });
      await s.serve(type2, 'k2');
      expect(s.reads).toEqual([]);
    });
  });

  describe('arming', () => {
    const ready = (s: ReturnType<typeof setup>, r = reader()) =>
      s.ev({ event: 'readers', readers: [r] });
    it('arms write with a hold and a window, and sends read when it ends', () => {
      const s = setup();
      ready(s);
      expect(s.r.armWrite('r-0123abcd', 'w-1', s.state.now + 30_000, true)).toBe(true);
      expect(s.sent.at(-1)).toEqual({
        op: 'readerArm',
        reader: 'r-0123abcd',
        intent: 'write',
        hold: 'w-1',
        expiresAt: s.state.now + 30_000,
        lock: true,
      });
      s.r.disarm();
      expect(s.sent.at(-1)).toEqual({ op: 'readerArm', reader: 'r-0123abcd', intent: 'read' });
      expect(s.r.armed()).toBeNull();
    });
    it('a reader that loses permission while armed is disarmed in the app too', () => {
      const s = setup({ role: 'kiosk' });
      ready(s, reader({ pinnedBy: 'staffMenu' }));
      expect(s.r.armWrite('r-0123abcd', 'h', s.state.now + 30_000)).toBe(true);
      s.ev({ event: 'readers', readers: [reader({ pinnedBy: 'device' })] });
      expect(s.r.armed()).toBeNull();
      expect(s.sent.at(-1)).toEqual({ op: 'readerArm', reader: 'r-0123abcd', intent: 'read' });
    });
    it('refuses a missing hold, a past or far window, an unknown reader', () => {
      const s = setup();
      ready(s);
      const n = s.state.now;
      expect(s.r.armWrite('r-0123abcd', '', n + 1000)).toBe(false);
      expect(s.r.armWrite('r-0123abcd', 'h', n - 1)).toBe(false);
      expect(s.r.armWrite('r-0123abcd', 'h', n + 6 * 60_000)).toBe(false);
      expect(s.r.armProgram('r-ffffffff', 'h', n + 1000)).toBe(false);
      expect(s.sent).toEqual([]);
    });
    it('refuses program over Bluetooth and write over Web Bluetooth', () => {
      const s = setup();
      ready(s, reader({ transport: 'bluetooth' }));
      expect(s.r.armProgram('r-0123abcd', 'h', s.state.now + 1000)).toBe(false);
      expect(s.r.armWrite('r-0123abcd', 'h', s.state.now + 1000)).toBe(true);
      const t = setup();
      ready(t, reader({ transport: 'web-bluetooth' }));
      expect(t.r.armWrite('r-0123abcd', 'h', t.state.now + 1000)).toBe(false);
    });
    it('refuses a kiosk reader not pinned from the staff menu, and use:false', () => {
      const s = setup({ role: 'kiosk' });
      ready(s);
      expect(s.r.armProgram('r-0123abcd', 'h', s.state.now + 1000)).toBe(false);
      const t = setup({ use: false });
      ready(t);
      expect(t.r.armWrite('r-0123abcd', 'h', t.state.now + 1000)).toBe(false);
    });
    it('arming a second reader disarms the first; expiry and stop send read', () => {
      const s = setup();
      s.ev({
        event: 'readers',
        readers: [reader(), reader({ id: 'r-11111111' })],
      });
      const n = s.state.now;
      s.r.armProgram('r-0123abcd', 'h', n + 5000);
      s.r.armProgram('r-11111111', 'h2', n + 5000);
      expect(s.sent.map((o) => `${o.reader}:${o.intent}`)).toEqual([
        'r-0123abcd:program',
        'r-0123abcd:read',
        'r-11111111:program',
      ]);
      const t = s.timers.filter((x) => x.live && x.ms === 5000);
      expect(t).toHaveLength(1);
      t[0]?.fn();
      expect(s.sent.at(-1)).toEqual({ op: 'readerArm', reader: 'r-11111111', intent: 'read' });
      s.r.armWrite('r-0123abcd', 'h', n + 5000);
      s.r.stop();
      expect(s.sent.at(-1)).toEqual({ op: 'readerArm', reader: 'r-0123abcd', intent: 'read' });
    });
    it('never arms on load or hello', () => {
      const s = setup();
      ready(s);
      s.r.reset();
      expect(s.sent.some((o) => o.op === 'readerArm')).toBe(false);
    });
    it('hands an armed reader card to the flow, not the reader', async () => {
      const s = setup();
      ready(s);
      s.r.armProgram('r-0123abcd', 'h', s.state.now + 5000);
      s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'a1', atr: ATR_A });
      await s.flush();
      expect(s.armedCards).toHaveLength(1);
      expect(s.sent.some((o) => o.op === 'readerApdu')).toBe(false);
    });
    it('an unsolicited readerError clears the arm', () => {
      const s = setup();
      ready(s);
      s.r.armWrite('r-0123abcd', 'h', s.state.now + 5000);
      s.ev({ event: 'readerError', reader: 'r-0123abcd', code: 'APDU_REFUSED' });
      expect(s.r.armed()).toBeNull();
      expect(s.errors).toHaveLength(1);
    });
  });

  describe('epoch', () => {
    it('drops a reply for a session begun before a new hello', async () => {
      const s = setup();
      s.ev({ event: 'readers', readers: [reader()] });
      s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'e1', atr: ATR_A });
      await s.flush();
      const op = s.sent.find((o) => o.op === 'readerApdu') as { id: string };
      const before = s.r.epoch();
      s.r.reset();
      expect(s.r.epoch()).toBe(before + 1);
      s.ev({ event: 'readers', readers: [reader()] });
      s.ev({ event: 'readerApdu', id: op.id, session: 'e1', responses: ['04A1B2C3D4E5F69000'] });
      await s.flush();
      expect(s.reads).toEqual([]);
      expect(s.sent.filter((o) => o.op === 'readerApdu')).toHaveLength(1);
    });
    it('drops a card event for a reader the new list does not hold', () => {
      const s = setup();
      s.r.reset();
      s.ev({ event: 'readerCard', reader: 'r-0123abcd', session: 'e2', atr: ATR_A });
      expect(s.reads).toEqual([]);
    });
  });

  describe('invalid events', () => {
    it.each([
      ['bad reader id', { event: 'readers', readers: [{ ...reader(), id: 'x' }] }],
      ['five readers', { event: 'readers', readers: Array.from({ length: 5 }, () => reader()) }],
      ['non-hex atr', { event: 'readerCard', reader: 'r-0123abcd', session: 's', atr: 'zz' }],
      [
        'long atr',
        { event: 'readerCard', reader: 'r-0123abcd', session: 's', atr: 'AA'.repeat(34) },
      ],
      [
        'too many responses',
        { event: 'readerApdu', id: 'q1', session: 's', responses: Array(33).fill('9000') },
      ],
      ['bad response hex', { event: 'readerApdu', id: 'q1', session: 's', responses: ['9'] }],
      ['error naming nothing', { event: 'readerError', code: 'CARD_LOST' }],
      ['unknown code', { event: 'readerError', reader: 'r-0123abcd', code: 'X' }],
    ])('drops %s', async (_n, e) => {
      const s = setup();
      s.ev({ event: 'readers', readers: [reader()] });
      const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      expect(s.ev(e)).toBe(true);
      expect(log).toHaveBeenCalledWith('reader.event_invalid');
      log.mockRestore();
      expect(s.sent).toEqual([]);
      expect(s.reads).toEqual([]);
      if ((e as { event: string }).event === 'readers') expect(s.r.readers()).toHaveLength(1);
    });
  });
});
