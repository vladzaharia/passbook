import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ScanDisplayDocSchema } from '../../passkit/template/scan-display/schema.ts';
import { usableVerdictWord } from '../verdict-words.ts';
import { ScannerSettingsSchema, ScannerSettingsWriteSchema } from './scan.ts';
import {
  CustomerDisplaySettingsReadSchema,
  CustomerDisplaySettingsSchema,
  MARQUEE_PRESETS,
  omitRoutingSettings,
  RETIRED_V4_MESSAGE,
  ScreenModuleSchema,
  SessionVerdictReadSchema,
  SessionVerdictSchema,
  TemplateVerdictSchema,
  VerdictSettingsReadSchema,
  VerdictSettingsSchema,
} from './scan-customer-display.ts';
import {
  ReportedScanDeviceCapabilitiesSchema,
  ScanDeviceCapabilitiesSchema,
} from './scan-device.ts';
import { ScanDeviceOverridesWriteSchema } from './scanning-device-overrides-write.ts';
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
    expect(parsed).toEqual({ readerEdge: 'top', posters: [] });
  });

  it('reads posters, caps them at five and tolerates their absence', () => {
    const sha = 'a'.repeat(64);
    expect(CustomerDisplaySettingsReadSchema.parse({}).posters).toBeUndefined();
    expect(CustomerDisplaySettingsReadSchema.parse({ posters: [sha] }).posters).toEqual([sha]);
    expect(
      CustomerDisplaySettingsReadSchema.parse({ posters: Array(6).fill(sha) }).posters,
    ).toBeUndefined();
  });
});

describe('brightness settings', () => {
  it('rides in the customer display write and read, and a pre-G15 blob parses', () => {
    const brightness = {
      mode: 'fixed',
      fixed: 60,
      sleep: [{ days: [5], from: '22:00', to: '06:00' }],
    };
    expect(ok(CustomerDisplaySettingsSchema, { brightness })).toBe(true);
    expect(CustomerDisplaySettingsReadSchema.parse({ brightness }).brightness).toEqual(brightness);
    const old = { preset: 'split', readerEdge: 'top', dwell: { okMs: 3000 } };
    expect(ok(CustomerDisplaySettingsSchema, old)).toBe(true);
    expect(CustomerDisplaySettingsReadSchema.parse(old)).toEqual(old);
  });

  it('refuses idle above ready on a write and reads the rest of a newer blob', () => {
    expect(ok(CustomerDisplaySettingsSchema, { brightness: { ready: 40, idle: 60 } })).toBe(false);
    expect(ok(CustomerDisplaySettingsSchema, { brightness: { level: 1 } })).toBe(false);
    const read = CustomerDisplaySettingsReadSchema.parse({
      preset: 'line',
      brightness: { mode: 'solar', ready: 55, tint: 'warm' },
    });
    expect(read).toEqual({ preset: 'line', brightness: { ready: 55 } });
    expect(CustomerDisplaySettingsReadSchema.parse({ brightness: 'bright' })).toEqual({});
  });

  it('is inside ScannerSettings write and read, and a session device override', () => {
    const display = { customer: { brightness: { idleAfterMin: 5 } } };
    expect(ok(ScannerSettingsWriteSchema.shape.display, display)).toBe(true);
    expect(ScannerSettingsSchema.shape.display.parse(display)?.customer?.brightness).toEqual({
      idleAfterMin: 5,
    });
    expect(ok(ScanDeviceOverridesSchema, { display })).toBe(true);
  });
});

describe('verdict settings', () => {
  it('takes a full style with slots, routes and the screen lane', () => {
    expect(
      ok(VerdictSettingsSchema, {
        style: 'v3',
        layout: 'arrow-hero',
        arrows: 'chevrons',
        fill: 'wash',
        glyphSize: 'hero',
        caps: true,
        route: { arrow: 'right', lane: 'Lane 2' },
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
  it('lints the screen lane and refuses a reason-shaped one', () => {
    expect(ok(VerdictSettingsSchema, { route: { arrow: 'left' } })).toBe(true);
    expect(ok(VerdictSettingsSchema, { route: { arrow: 'sideways' } })).toBe(false);
    expect(ok(VerdictSettingsSchema, { route: { arrow: 'left', lane: 'Denied' } })).toBe(false);
    expect(ok(VerdictSettingsSchema, { route: { arrow: 'left', lane: 'x'.repeat(11) } })).toBe(
      false,
    );
  });
  it('refuses the retired V4 style, layout and split sides on write with one stable issue', () => {
    for (const [doc, key] of [
      [{ style: 'v4' }, 'style'],
      [{ layout: 'split' }, 'layout'],
      [{ split: { go: 'left', desk: 'right', words: ['a', 'b'] } }, 'split'],
    ] as const) {
      const result = VerdictSettingsSchema.safeParse(doc);
      expect(result.success).toBe(false);
      const issue = result.error?.issues[0];
      expect(issue).toMatchObject({ code: 'custom', message: RETIRED_V4_MESSAGE, path: [key] });
    }
    expect(RETIRED_V4_MESSAGE).toBe("Verdict style v4 is retired; use v3 with routeStyle 'rail'.");
  });
  it('takes a route style and leaves a missing one absent', () => {
    expect(ok(VerdictSettingsSchema, { routeStyle: 'rail' })).toBe(true);
    expect(ok(VerdictSettingsSchema, { routeStyle: 'edge' })).toBe(false);
    expect(VerdictSettingsSchema.parse({}).routeStyle).toBeUndefined();
    expect(VerdictSettingsSchema.parse({ style: 'v3' })).not.toHaveProperty('routeStyle');
    expect(VerdictSettingsReadSchema.parse({ style: 'v3' }).routeStyle).toBeUndefined();
    expect(VerdictSettingsReadSchema.parse({ routeStyle: 'rail' }).routeStyle).toBe('rail');
  });
  it('a write without routeStyle does not override a stored rail', () => {
    const stored = { routeStyle: 'rail', route: { arrow: 'left' } } as const;
    const write = VerdictSettingsSchema.parse({ style: 'v3', fill: 'sheet' });
    expect({ ...stored, ...write }.routeStyle).toBe('rail');
    const override = ScanDeviceOverridesWriteSchema.parse({
      display: { customer: { verdict: { fill: 'sheet' } } },
    });
    expect(JSON.stringify(override)).not.toContain('routeStyle');
  });
  it('a V4 lookalike on another style is not migrated', () => {
    const parsed = VerdictSettingsReadSchema.parse({
      style: 'v3',
      split: { go: 'left', desk: 'right', words: ['a', 'b'] },
    });
    expect(parsed).toEqual({ style: 'v3' });
    expect(VerdictSettingsReadSchema.parse({ fill: 'wash' })).toEqual({ fill: 'wash' });
  });
  it('maps every split side and ignores an inherited key', () => {
    const read = (go: string, desk: string) =>
      VerdictSettingsReadSchema.parse({ style: 'v4', split: { go, desk, words: ['a', 'b'] } });
    expect(read('top', 'bottom')).toMatchObject({ route: { arrow: 'ahead' }, deskRoute: 'back' });
    expect(read('left', 'right')).toMatchObject({ route: { arrow: 'left' }, deskRoute: 'right' });
    const odd = read('constructor', '__proto__');
    expect(odd).toMatchObject({ style: 'v3', routeStyle: 'rail' });
    expect(odd).not.toHaveProperty('route');
    expect(odd).not.toHaveProperty('deskRoute');
  });
  it('an old client schema still reads a V3 rail payload', () => {
    const oldClient = z.object({
      style: z.enum(['v1', 'v2', 'v3']),
      route: z.object({ arrow: z.enum(['left', 'right', 'ahead', 'back']) }).optional(),
    });
    const payload = VerdictSettingsReadSchema.parse({
      style: 'v3',
      routeStyle: 'rail',
      route: { arrow: 'right' },
    });
    expect(oldClient.parse(payload)).toEqual({ style: 'v3', route: { arrow: 'right' } });
  });
  it('reads a saved V4 as V3 and keeps its route', () => {
    const parsed = VerdictSettingsReadSchema.parse({
      style: 'v4',
      layout: 'split',
      fill: 'sheet',
      split: { go: 'right', desk: 'left', words: ['Entry', 'Desk'] },
    });
    expect(parsed).toEqual({
      style: 'v3',
      layout: 'arrow-hero',
      fill: 'sheet',
      route: { arrow: 'right' },
      routeStyle: 'rail',
      deskRoute: 'left',
    });
  });
  it('keeps a route already set when it reads a saved V4', () => {
    const parsed = VerdictSettingsReadSchema.parse({
      style: 'v4',
      route: { arrow: 'ahead', lane: 'Lane 2' },
      split: { go: 'left', desk: 'right', words: ['a', 'b'] },
    });
    expect(parsed.route).toEqual({ arrow: 'ahead', lane: 'Lane 2' });
    expect(parsed.style).toBe('v3');
    expect(parsed.routeStyle).toBe('rail');
  });
  it('reads a saved V4 through the customer display settings', () => {
    const parsed = CustomerDisplaySettingsReadSchema.parse({
      preset: 'validator',
      verdict: { style: 'v4', split: { go: 'left', desk: 'right', words: ['a', 'b'] } },
    });
    expect(parsed.verdict).toMatchObject({
      style: 'v3',
      routeStyle: 'rail',
      route: { arrow: 'left' },
    });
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
  it('keeps a stored session word on a read; the screen falls back to the default', () => {
    const stored = { words: { desk: 'Denied' } };
    expect(ok(SessionVerdictSchema, stored)).toBe(false);
    const read = SessionVerdictReadSchema.parse(stored);
    expect(read.words?.desk).toBe('Denied');
    expect(usableVerdictWord(read.words?.desk, 'desk', 'See the desk')).toBe('See the desk');
  });
  it('lints refusedLine as a desk line', () => {
    expect(ok(SessionCustomerSettingsSchema, { refusedLine: 'Entry denied' })).toBe(false);
    expect(ok(SessionCustomerSettingsSchema, { refusedLine: 'Payment due' })).toBe(false);
    expect(ok(SessionCustomerSettingsSchema, { refusedLine: 'Ask inside' })).toBe(true);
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

describe('verdict sub lines and lanes', () => {
  it('keeps sub text off desk and hold, which carry no sub', () => {
    expect(
      ok(VerdictSettingsSchema, { slots: { desk: { sub: { kind: 'text', text: 'Hi' } } } }),
    ).toBe(false);
    expect(ok(VerdictSettingsSchema, { slots: { hold: { sub: { kind: 'greet' } } } })).toBe(false);
    expect(
      ok(VerdictSettingsSchema, { slots: { in: { sub: { kind: 'text', text: 'Enjoy' } } } }),
    ).toBe(true);
  });
  it('runs the word rules on every sub text', () => {
    for (const slot of ['in', 'out', 'value'])
      expect(
        ok(VerdictSettingsSchema, { slots: { [slot]: { sub: { kind: 'text', text: 'Denied' } } } }),
      ).toBe(false);
    expect(
      ok(VerdictSettingsSchema, { slots: { in: { sub: { kind: 'text', text: 'D\u0435nied' } } } }),
    ).toBe(false);
  });
  it('runs the word rules on a route lane and folds look-alikes', () => {
    const lane = (text: string) => ({ routes: [{ when: {}, route: 'ahead', lane: text }] });
    expect(ok(VerdictSettingsSchema, lane('Lane 2'))).toBe(true);
    expect(ok(VerdictSettingsSchema, lane('Denied'))).toBe(false);
    expect(ok(VerdictSettingsSchema, lane('D\u00E9nied'))).toBe(false);
    expect(ok(VerdictSettingsSchema, lane('\uFF24\uFF45\uFF4E\uFF49\uFF45\uFF44'))).toBe(false);
  });
  it('keeps a stored word on a read and refuses it on a write', () => {
    const stored = { slots: { in: { word: 'Denied', sub: { kind: 'text', text: 'Denied' } } } };
    expect(ok(VerdictSettingsSchema, stored)).toBe(false);
    expect(VerdictSettingsReadSchema.parse(stored).slots?.in?.word).toBe('Denied');
  });
});

describe('omitRoutingSettings', () => {
  const settings = {
    display: {
      customer: {
        preset: 'strip',
        verdict: { style: 'v2', routes: [{ when: {}, route: 'ahead' }], deskRoute: 'back' },
      },
    },
    other: 1,
  };
  it('drops the routes and keeps the rest, without touching the input', () => {
    const out = omitRoutingSettings(settings);
    expect(out.display.customer.verdict).toEqual({ style: 'v2', deskRoute: 'back' });
    expect(out.other).toBe(1);
    expect(settings.display.customer.verdict).toHaveProperty('routes');
  });
  it('returns settings without routes as they are', () => {
    const plain = { display: { customer: { verdict: { style: 'v1' } } } };
    expect(omitRoutingSettings(plain)).toBe(plain);
    expect(omitRoutingSettings({})).toEqual({});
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

describe('buddy and scenes settings', () => {
  it('writes strictly and reads an unreadable value as absent', () => {
    expect(ok(CustomerDisplaySettingsSchema, { buddy: false, scenes: 'lively' })).toBe(true);
    expect(ok(CustomerDisplaySettingsSchema, { scenes: 'wild' })).toBe(false);
    expect(ok(CustomerDisplaySettingsSchema, { buddy: 'yes' })).toBe(false);
    const read = CustomerDisplaySettingsReadSchema.parse({ buddy: 'yes', scenes: 'wild' });
    expect(read.buddy).toBeUndefined();
    expect(read.scenes).toBeUndefined();
  });

  it('an old stored blob with neither field still parses', () => {
    const read = CustomerDisplaySettingsReadSchema.parse({ preset: 'split' });
    expect(read).toEqual({ preset: 'split' });
  });
});
