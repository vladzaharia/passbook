import { describe, expect, it } from 'vitest';
import { ScanDisplayDocSchema } from '../../passkit/template/scan-display/schema.ts';
import { ScannerSettingsSchema, ScannerSettingsWriteSchema } from './scan.ts';
import {
  CustomerDisplaySettingsReadSchema,
  CustomerDisplaySettingsSchema,
  MARQUEE_PRESETS,
  ScreenModuleSchema,
  SessionVerdictSchema,
  TemplateVerdictSchema,
  VerdictSettingsSchema,
} from './scan-customer-display.ts';
import {
  ReportedScanDeviceCapabilitiesSchema,
  ScanDeviceCapabilitiesSchema,
} from './scan-device.ts';
import { ScanDeviceOverridesSchema, SessionCustomerSettingsSchema } from './scanning-sessions.ts';

const ok = (schema: { safeParse: (v: unknown) => { success: boolean } }, value: unknown) =>
  schema.safeParse(value).success;

describe('CustomerDisplaySettingsSchema', () => {
  it('is all optional: an empty write means the preset defaults', () => {
    expect(ok(CustomerDisplaySettingsSchema, {})).toBe(true);
  });
  it('takes every preset and refuses another', () => {
    for (const preset of MARQUEE_PRESETS)
      expect(ok(CustomerDisplaySettingsSchema, { preset })).toBe(true);
    expect(MARQUEE_PRESETS).toHaveLength(9);
    expect(ok(CustomerDisplaySettingsSchema, { preset: 'poster' })).toBe(false);
  });
  it('bounds dwell and takes either side alone', () => {
    expect(ok(CustomerDisplaySettingsSchema, { dwell: { okMs: 1000, seeDeskMs: 20000 } })).toBe(
      true,
    );
    expect(ok(CustomerDisplaySettingsSchema, { dwell: { okMs: 15000 } })).toBe(true);
    expect(ok(CustomerDisplaySettingsSchema, { dwell: { okMs: 999 } })).toBe(false);
    expect(ok(CustomerDisplaySettingsSchema, { dwell: { okMs: 15001 } })).toBe(false);
    expect(ok(CustomerDisplaySettingsSchema, { dwell: { seeDeskMs: 1999 } })).toBe(false);
    expect(ok(CustomerDisplaySettingsSchema, { dwell: { seeDeskMs: 20001 } })).toBe(false);
  });
  it('takes the reader edge values', () => {
    for (const readerEdge of ['auto', 'top', 'bottom', 'left', 'right', 'none']) {
      expect(ok(CustomerDisplaySettingsSchema, { readerEdge })).toBe(true);
    }
    expect(ok(CustomerDisplaySettingsSchema, { readerEdge: 'middle' })).toBe(false);
  });

  const base = { on: true, position: 'auto' } as const;
  it('takes each module kind with its own fields only', () => {
    const modules = [
      { kind: 'accepted', ...base, show: 'art' },
      { kind: 'howto', ...base, motion: 'simple' },
      { kind: 'hours', ...base },
      { kind: 'event', ...base },
      { kind: 'getPass', ...base },
      { kind: 'message', ...base, text: 'Back at 2' },
      { kind: 'wifi', ...base, network: 'Guest', key: 'secret', qr: true },
      { kind: 'help', ...base },
    ];
    for (const module of modules) expect(ok(ScreenModuleSchema, module)).toBe(true);
    expect(ok(CustomerDisplaySettingsSchema, { modules })).toBe(true);
    expect(ok(ScreenModuleSchema, { kind: 'hours', ...base, text: 'x' })).toBe(false);
    expect(ok(ScreenModuleSchema, { kind: 'accepted', ...base })).toBe(false);
    expect(ok(ScreenModuleSchema, { kind: 'url', ...base })).toBe(false);
  });
  it('bounds the module text and Wi-Fi fields', () => {
    const message = (text: string) => ({ kind: 'message', ...base, text });
    expect(ok(ScreenModuleSchema, message('x'.repeat(80)))).toBe(true);
    expect(ok(ScreenModuleSchema, message('x'.repeat(81)))).toBe(false);
    const wifi = (network: string, key: string) => ({
      kind: 'wifi',
      ...base,
      network,
      key,
      qr: false,
    });
    expect(ok(ScreenModuleSchema, wifi('n'.repeat(32), 'k'.repeat(63)))).toBe(true);
    expect(ok(ScreenModuleSchema, wifi('n'.repeat(33), 'k'))).toBe(false);
    expect(ok(ScreenModuleSchema, wifi('n', 'k'.repeat(64)))).toBe(false);
  });
  it('allows each module kind once', () => {
    const hours = { kind: 'hours', ...base };
    expect(ok(CustomerDisplaySettingsSchema, { modules: [hours, hours] })).toBe(false);
  });
  it('refuses posters while they are reserved', () => {
    expect(ok(CustomerDisplaySettingsSchema, { posters: null })).toBe(false);
    expect(ok(CustomerDisplaySettingsSchema, { posters: ['a'.repeat(64)] })).toBe(false);
    expect(ok(CustomerDisplaySettingsSchema, {})).toBe(true);
  });
  it('refuses an unknown key on a write', () => {
    expect(ok(CustomerDisplaySettingsSchema, { theme: 'dark' })).toBe(false);
  });
});

describe('CustomerDisplaySettingsReadSchema', () => {
  it('keeps what reads and drops what does not, so a newer server never blanks a screen', () => {
    const parsed = CustomerDisplaySettingsReadSchema.parse({
      preset: 'hologram',
      readerEdge: 'top',
      dwell: { okMs: 5 },
      posters: [],
      extra: 1,
    });
    expect(parsed).toEqual({ readerEdge: 'top' });
  });
});

describe('verdict settings', () => {
  it('takes a full style with slots, routes and split lanes', () => {
    expect(
      ok(VerdictSettingsSchema, {
        style: 'v4',
        layout: 'split',
        arrows: 'chevrons',
        fill: 'wash',
        glyphSize: 'hero',
        caps: true,
        split: { go: 'left', desk: 'right', words: ['Go in', 'Desk'] },
        slots: {
          in: { word: 'Welcome, {name}', icon: 'check', sub: { kind: 'greet' } },
          out: { word: 'Goodbye', sub: { kind: 'text', text: 'Come again' } },
          hold: { word: 'Please wait', icon: 'dots' },
          desk: { word: 'See a staff member', icon: 'desk' },
        },
        routes: [{ when: { zones: ['z1'] }, route: 'left', lane: '2' }],
        deskRoute: 'back',
        holdRoute: null,
      }),
    ).toBe(true);
  });
  it('pairs each slot with its glyph family', () => {
    expect(ok(VerdictSettingsSchema, { slots: { in: { icon: 'bell' } } })).toBe(false);
    expect(ok(VerdictSettingsSchema, { slots: { desk: { icon: 'check' } } })).toBe(false);
    expect(ok(VerdictSettingsSchema, { slots: { desk: { icon: { mark: 'a'.repeat(64) } } } })).toBe(
      true,
    );
  });
  it('runs the word lint on every slot', () => {
    expect(ok(VerdictSettingsSchema, { slots: { in: { word: 'Denied' } } })).toBe(false);
    expect(ok(VerdictSettingsSchema, { slots: { desk: { word: 'Low balance' } } })).toBe(false);
    expect(ok(VerdictSettingsSchema, { slots: { hold: { word: 'Back in 5' } } })).toBe(false);
    expect(ok(VerdictSettingsSchema, { slots: { value: { word: 'Hi {name}' } } })).toBe(false);
    expect(
      ok(VerdictSettingsSchema, {
        slots: { in: { word: 'Welcome' }, desk: { word: 'Welcome back' } },
      }),
    ).toBe(false);
    expect(ok(VerdictSettingsSchema, { slots: { in: { word: 'x'.repeat(21) } } })).toBe(false);
  });
  it('needs different sides for go and desk, and lints the lane words', () => {
    expect(
      ok(VerdictSettingsSchema, { split: { go: 'left', desk: 'left', words: ['a', 'b'] } }),
    ).toBe(false);
    expect(
      ok(VerdictSettingsSchema, { split: { go: 'left', desk: 'right', words: ['Denied', 'b'] } }),
    ).toBe(false);
    expect(
      ok(VerdictSettingsSchema, {
        split: { go: 'left', desk: 'right', words: ['x'.repeat(13), 'b'] },
      }),
    ).toBe(false);
  });
  it('caps routes at eight and refuses a reason-shaped rule', () => {
    const rule = { when: {}, route: 'ahead' };
    expect(ok(VerdictSettingsSchema, { routes: Array.from({ length: 8 }, () => rule) })).toBe(true);
    expect(ok(VerdictSettingsSchema, { routes: Array.from({ length: 9 }, () => rule) })).toBe(
      false,
    );
    expect(
      ok(VerdictSettingsSchema, { routes: [{ when: { balance: 'low' }, route: 'ahead' }] }),
    ).toBe(false);
    expect(
      ok(VerdictSettingsSchema, { routes: [{ when: {}, route: 'ahead', lane: 'x'.repeat(11) }] }),
    ).toBe(false);
  });

  it('keeps desk and hold out of the template doc', () => {
    expect(
      ok(TemplateVerdictSchema, { in: { word: 'Welcome' }, out: { word: 'Bye' }, value: {} }),
    ).toBe(true);
    expect(ok(TemplateVerdictSchema, { desk: { word: 'See us' } })).toBe(false);
    expect(ok(TemplateVerdictSchema, { hold: { word: 'Wait' } })).toBe(false);
    expect(ok(TemplateVerdictSchema, { in: { word: 'Denied' } })).toBe(false);
    const doc = (verdict: unknown) =>
      ScanDisplayDocSchema.safeParse({ v: 1, header: {}, customer: { verdict } }).success;
    expect(doc({ in: { word: 'Welcome' } })).toBe(true);
    expect(doc({ desk: { word: 'See us' } })).toBe(false);
  });
  it('takes one word per slot from a session', () => {
    expect(ok(SessionVerdictSchema, { words: { in: 'Welcome', desk: 'See the desk' } })).toBe(true);
    expect(ok(SessionVerdictSchema, { words: { desk: 'Denied' } })).toBe(false);
    expect(ok(SessionVerdictSchema, { words: { in: 'Welcome', desk: 'Welcome back' } })).toBe(
      false,
    );
    expect(ok(SessionVerdictSchema, { words: { badge: 'x' } })).toBe(false);
  });
  it('keeps refusedLine beside verdict.words on a session', () => {
    expect(ok(SessionCustomerSettingsSchema, { refusedLine: 'See the desk' })).toBe(true);
    expect(
      ok(SessionCustomerSettingsSchema, {
        refusedLine: 'See the desk',
        verdict: { words: { desk: 'Desk' } },
      }),
    ).toBe(true);
  });
});

describe('where the settings sit', () => {
  const customer = { preset: 'strip', verdict: { style: 'v2' } };
  it('rides on scanner display settings, strict on a write and tolerant on a read', () => {
    expect(ok(ScannerSettingsWriteSchema.shape.display, { customer })).toBe(true);
    expect(ok(ScannerSettingsWriteSchema.shape.display, { customer: { preset: 'x' } })).toBe(false);
    const read = ScannerSettingsSchema.shape.display.parse({
      customer: { preset: 'x', readerEdge: 'top' },
    });
    expect(read?.customer).toEqual({ readerEdge: 'top' });
  });
  it('rides on a session device override', () => {
    expect(ok(ScanDeviceOverridesSchema, { display: { customer } })).toBe(true);
  });
});

describe('device capabilities', () => {
  const caps = {
    width: 800,
    height: 600,
    touch: true,
    camera: 'available',
    keyboard: false,
    nativeBarcode: false,
  };
  it('refuses ways in the stored capabilities and takes it in the report', () => {
    expect(ok(ScanDeviceCapabilitiesSchema, { ...caps, ways: ['camera'] })).toBe(false);
    const reported = { ...caps, surfaces: ['operator'], preferred: 'operator' };
    expect(
      ok(ReportedScanDeviceCapabilitiesSchema, { ...reported, ways: ['camera', 'typed'] }),
    ).toBe(true);
    expect(ok(ReportedScanDeviceCapabilitiesSchema, { ...reported, ways: ['gps'] })).toBe(false);
    expect(
      ok(ReportedScanDeviceCapabilitiesSchema, { ...reported, ways: ['a', 'b', 'c', 'd', 'e'] }),
    ).toBe(false);
    expect(ok(ReportedScanDeviceCapabilitiesSchema, reported)).toBe(true);
  });
});
