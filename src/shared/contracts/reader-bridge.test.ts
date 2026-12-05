import { describe, expect, it } from 'vitest';
import {
  isWebBluetoothEscapeAllowed,
  NFC_READERS_FEATURE,
  programArmWindowOk,
  READER_ERROR_CODES,
  ReaderErrorCodeSchema,
  ReaderEventSchema,
  ReaderOpSchema,
  ReaderStateSchema,
  WEB_BLUETOOTH_ESCAPES,
} from './reader-bridge.ts';

const state = {
  id: 'r-4f21a0b3',
  model: 'acr1555u',
  transport: 'bluetooth',
  state: 'ready',
  active: true,
  mode: 'app',
  pinned: true,
  pinnedBy: 'device',
  passThrough: true,
} as const;

describe('feature and codes', () => {
  it('names the feature and lists the twelve error codes', () => {
    expect(NFC_READERS_FEATURE).toBe('nfcReaders');
    expect(READER_ERROR_CODES).toHaveLength(13);
    expect(ReaderErrorCodeSchema.safeParse('READER_UNENCRYPTED').success).toBe(true);
    expect(ReaderErrorCodeSchema.safeParse('READER_OTHER').success).toBe(false);
  });
});

describe('ReaderState', () => {
  it('accepts a reader and drops unknown fields', () => {
    const parsed = ReaderStateSchema.parse({ ...state, serial: 'SECRET' });
    expect(parsed).toEqual(state);
  });

  it('takes printable ASCII text and a hashed reader id only', () => {
    const bad = (extra: object) => ReaderStateSchema.safeParse({ ...state, ...extra }).success;
    expect(bad({ label: 'ACR1555U ·4F21' })).toBe(false);
    expect(bad({ label: 'ACR1555U \u202Eevil' })).toBe(false);
    expect(bad({ label: 'a\nb' })).toBe(false);
    expect(bad({ firmware: '1.3\u0000' })).toBe(false);
    expect(bad({ label: 'ACR1555U 4F21', firmware: '1.3.1' })).toBe(true);
    expect(bad({ id: 'r-4F21A0B3' })).toBe(false);
    expect(bad({ id: 'r-4f21a0b' })).toBe(false);
    expect(bad({ id: 'serial-123' })).toBe(false);
    expect(bad({ pinnedBy: 'other' })).toBe(false);
    expect(
      ReaderEventSchema.safeParse({ event: 'readerFound', id: 'a', handle: 'h', name: 'AC\u202ER' })
        .success,
    ).toBe(false);
  });

  it('refuses an unknown model and an overlong label', () => {
    expect(ReaderStateSchema.safeParse({ ...state, model: 'acr122' }).success).toBe(false);
    expect(ReaderStateSchema.safeParse({ ...state, label: 'x'.repeat(41) }).success).toBe(false);
  });
});

describe('ops', () => {
  const ok = (op: unknown) => ReaderOpSchema.safeParse(op).success;
  it('parses every op', () => {
    expect(ok({ op: 'readerDiscover', id: 'a', transport: 'bluetooth', timeoutMs: 30_000 })).toBe(
      true,
    );
    expect(ok({ op: 'readerPair', id: 'a', handle: 'h' })).toBe(true);
    expect(ok({ op: 'readerForget', reader: 'r-1' })).toBe(true);
    expect(ok({ op: 'readerMode', id: 'a', reader: 'r-1', mode: 'keyboard' })).toBe(true);
    expect(ok({ op: 'readerArm', reader: 'r-1', intent: 'read' })).toBe(true);
    expect(ok({ op: 'readerApdu', id: 'a', session: 's', apdus: ['FFCA000000'] })).toBe(true);
    expect(ok({ op: 'readerCardDone', session: 's' })).toBe(true);
  });

  it('bounds discovery, modes and apdu lists', () => {
    expect(ok({ op: 'readerDiscover', id: 'a', transport: 'bluetooth', timeoutMs: 30_001 })).toBe(
      false,
    );
    expect(ok({ op: 'readerDiscover', id: 'a', transport: 'usb', timeoutMs: 1000 })).toBe(false);
    expect(ok({ op: 'readerMode', id: 'a', reader: 'r', mode: 'unknown' })).toBe(false);
    expect(ok({ op: 'readerApdu', id: 'a', session: 's', apdus: [] })).toBe(false);
    expect(ok({ op: 'readerApdu', id: 'a', session: 's', apdus: Array(33).fill('00') })).toBe(
      false,
    );
    expect(ok({ op: 'readerApdu', id: 'a', session: 's', apdus: ['0'] })).toBe(false);
    expect(ok({ op: 'readerApdu', id: 'a', session: 's', apdus: ['00'.repeat(261)] })).toBe(false);
  });

  it('arms program only with a hold and an expiry', () => {
    expect(ok({ op: 'readerArm', reader: 'r', intent: 'program' })).toBe(false);
    expect(
      ok({
        op: 'readerArm',
        reader: 'r',
        intent: 'program',
        hold: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b',
      }),
    ).toBe(false);
    expect(
      ok({
        op: 'readerArm',
        reader: 'r',
        intent: 'program',
        hold: '0191a2b3-c4d5-7e6f-8a9b-0c1d2e3f4a5b',
        expiresAt: 5,
      }),
    ).toBe(true);
    expect(ok({ op: 'readerArm', reader: 'r', intent: 'other' })).toBe(false);
  });

  it('keeps a program hold inside a five minute window', () => {
    expect(programArmWindowOk(1_000, 999)).toBe(true);
    expect(programArmWindowOk(300_999, 999)).toBe(true);
    expect(programArmWindowOk(301_000, 999)).toBe(false);
    expect(programArmWindowOk(999, 999)).toBe(false);
    expect(programArmWindowOk(500, 999)).toBe(false);
  });
});

describe('events', () => {
  const ok = (event: unknown) => ReaderEventSchema.safeParse(event).success;
  it('parses every event', () => {
    expect(ok({ event: 'readers', readers: [state] })).toBe(true);
    expect(ok({ event: 'readerFound', id: 'a', handle: 'h', name: 'ACR1555U' })).toBe(true);
    expect(ok({ event: 'readerPaired', id: 'a', reader: state })).toBe(true);
    expect(ok({ event: 'readerError', id: 'a', code: 'READER_NOT_FOUND' })).toBe(true);
    expect(ok({ event: 'readerError', reader: 'r', code: 'READER_LOCKED' })).toBe(true);
    expect(ok({ event: 'readerModeSet', id: 'a', reader: 'r', ok: true })).toBe(true);
    expect(ok({ event: 'readerCard', reader: 'r', session: 's', atr: '3B8F8001' })).toBe(true);
    expect(ok({ event: 'readerCardGone', reader: 'r', session: 's' })).toBe(true);
    expect(ok({ event: 'readerApdu', id: 'a', session: 's', responses: ['9000'] })).toBe(true);
  });

  it('bounds readers, names an error and limits apdu codes', () => {
    expect(ok({ event: 'readers', readers: Array(5).fill(state) })).toBe(false);
    expect(ok({ event: 'readerError', code: 'READER_LOCKED' })).toBe(false);
    expect(ok({ event: 'readerError', reader: 'r', code: 'NOPE' })).toBe(false);
    expect(
      ok({ event: 'readerApdu', id: 'a', session: 's', responses: [], refused: 'APDU_REFUSED' }),
    ).toBe(true);
    expect(
      ok({ event: 'readerApdu', id: 'a', session: 's', responses: [], code: 'CARD_LOST' }),
    ).toBe(true);
    expect(
      ok({ event: 'readerApdu', id: 'a', session: 's', responses: [], code: 'READER_LOCKED' }),
    ).toBe(false);
  });
});

describe('Web Bluetooth escapes', () => {
  it('is exactly the four read-only commands', () => {
    expect([...WEB_BLUETOOTH_ESCAPES]).toEqual([
      'E000001800',
      'E000005200',
      'E000007700',
      'E000005000',
    ]);
    for (const e of WEB_BLUETOOTH_ESCAPES)
      expect(isWebBluetoothEscapeAllowed(e.toLowerCase())).toBe(true);
  });

  it('refuses key, auth-mode, standby, keyboard and host-interface commands', () => {
    for (const e of [
      'E0000076' + '00',
      'E0000077' + '01',
      'E0000048' + '3C',
      'E000005B00',
      'E0000090023000',
      'E0000093010' + '0',
      'E000000F00',
      'E000007300',
      'E00000730400',
      '',
    ])
      expect(isWebBluetoothEscapeAllowed(e)).toBe(false);
  });
});
