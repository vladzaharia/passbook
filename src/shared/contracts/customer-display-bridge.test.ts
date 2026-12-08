import { describe, expect, it } from 'vitest';
import {
  DISPLAY_MESSAGE_MAX_BYTES,
  DisplayMessageSchema,
  DisplayPageHelloSchema,
  downgradeDisplayMessage,
  parseDisplayMessage,
} from './customer-display-bridge.ts';

const old = { status: 'accepted', revision: 4, branding: null, sound: true };
const view = {
  v: 1,
  ref: 'r1',
  at: 1,
  where: 'Door',
  screen: 'ok',
  band: { headline: 'Welcome', sub: null },
  greet: null,
  chips: [],
  panel: null,
  lines: [],
  milestone: null,
  test: false,
};

describe('DisplayMessageSchema', () => {
  it('still parses the status-only message native sent before', () => {
    expect(DisplayMessageSchema.safeParse(old).success).toBe(true);
    expect(DisplayMessageSchema.safeParse({ status: 'ready', revision: 0 }).success).toBe(true);
  });
  it('takes a view, screen info, settings and a level', () => {
    const message = {
      ...old,
      view: { ...view, glyph: 'check', direction: 'in' },
      screenInfo: { rev: '0123456789abcdef', media: [], passes: [], more: 0, ways: [], marks: [] },
      display: { preset: 'strip', dwell: { okMs: 3000 } },
      level: 2,
    };
    expect(DisplayMessageSchema.safeParse(message).success).toBe(true);
  });
  it('takes a null view as idle', () => {
    expect(DisplayMessageSchema.safeParse({ ...old, view: null }).success).toBe(true);
  });
  it('drops a newer view key rather than blanking the screen', () => {
    const parsed = DisplayMessageSchema.parse({
      ...old,
      view: { ...view, future: 1, screen: 'queued' },
    });
    expect(parsed.view).not.toHaveProperty('future');
    expect(parsed.view?.screen).toBe('see_desk');
  });
  it('drops a newer shell key and reads an out-of-range level as absent', () => {
    expect(DisplayMessageSchema.parse({ ...old, token: 'x' })).not.toHaveProperty('token');
    expect(DisplayMessageSchema.parse({ ...old, level: 0 }).level).toBeUndefined();
    expect(DisplayMessageSchema.parse({ ...old, level: 10 }).level).toBeUndefined();
    expect(DisplayMessageSchema.safeParse({ ...old, status: 'nope' }).success).toBe(false);
  });
  it('drops a newer screen info key instead of blanking the screen', () => {
    const message = {
      ...old,
      screenInfo: {
        rev: '0123456789abcdef',
        media: [],
        passes: [],
        more: 0,
        ways: [],
        marks: [],
        futureKey: true,
      },
    };
    expect(DisplayMessageSchema.parse(message).screenInfo).not.toHaveProperty('futureKey');
    expect(
      DisplayMessageSchema.parse({ ...message, screenInfo: { rev: 'bad' } }).screenInfo,
    ).toBeUndefined();
  });
});

describe('DisplayMessageSchema timeZone', () => {
  it('reads an old message without one, a new message with one, and an invalid zone as absent', () => {
    expect(DisplayMessageSchema.parse(old).timeZone).toBeUndefined();
    expect(DisplayMessageSchema.parse({ ...old, timeZone: 'Asia/Tokyo' }).timeZone).toBe(
      'Asia/Tokyo',
    );
    const bad = DisplayMessageSchema.safeParse({ ...old, timeZone: 'Mars/Base' });
    expect(bad.success && bad.data.timeZone).toBeUndefined();
    const num = DisplayMessageSchema.safeParse({ ...old, timeZone: 5 });
    expect(num.success && num.data.timeZone).toBeUndefined();
  });
  it('is left in by the downgrade at every level', () => {
    const raw = JSON.stringify({ ...old, timeZone: 'Asia/Tokyo' });
    expect(downgradeDisplayMessage(raw, 1)).toMatchObject({ timeZone: 'Asia/Tokyo' });
    expect(downgradeDisplayMessage(raw, 2)).toMatchObject({ timeZone: 'Asia/Tokyo' });
  });
});

describe('parseDisplayMessage', () => {
  it('parses a message under 16 KB', () => {
    expect(parseDisplayMessage(JSON.stringify(old)).success).toBe(true);
  });
  it('refuses one over 16 KB even when it is otherwise valid', () => {
    const big = JSON.stringify({
      ...old,
      branding: { name: 'x', accent: null, logoSha: null },
      pad: ' '.repeat(DISPLAY_MESSAGE_MAX_BYTES),
    });
    expect(parseDisplayMessage(big).success).toBe(false);
    const padded = `${JSON.stringify(old)}${' '.repeat(DISPLAY_MESSAGE_MAX_BYTES)}`;
    expect(parseDisplayMessage(padded).success).toBe(false);
  });
  it('counts bytes, not characters', () => {
    const wide = `${JSON.stringify(old)}${'é'.repeat(DISPLAY_MESSAGE_MAX_BYTES / 2)}`;
    expect(parseDisplayMessage(wide).success).toBe(false);
  });
  it('fails on invalid JSON without throwing', () => {
    expect(parseDisplayMessage('{not json').success).toBe(false);
  });
});

describe('DisplayPageHelloSchema', () => {
  it('carries the features and the level the page speaks', () => {
    expect(DisplayPageHelloSchema.parse({ features: ['customerView'], level: 2 })).toEqual({
      features: ['customerView'],
      level: 2,
    });
  });
  it('reads an absent level as absent, so the shell treats it as 1', () => {
    expect(DisplayPageHelloSchema.parse({ features: ['customerView'] }).level).toBeUndefined();
    expect(DisplayPageHelloSchema.parse({}).features).toBeUndefined();
  });
  it('drops an unreadable level and a key it does not know', () => {
    const parsed = DisplayPageHelloSchema.parse({ level: 'two', future: true });
    expect(parsed.level).toBeUndefined();
    expect(parsed).not.toHaveProperty('future');
  });
});

describe('downgradeDisplayMessage', () => {
  const full = JSON.stringify({
    ...old,
    level: 2,
    future: 1,
    view: { ...view, screen: 'hold', glyph: 'hand-raised', route: 'back' },
  });
  it('is unchanged from level 2', () => {
    expect(downgradeDisplayMessage(full, 2)).toEqual(JSON.parse(full));
  });
  it('downgrades the view and drops level below 2', () => {
    const out = downgradeDisplayMessage(full) as Record<string, unknown>;
    expect(out.level).toBeUndefined();
    expect(out.future).toBe(1);
    expect(out.view).toEqual({ ...view, screen: 'see_desk' });
  });
  it('removes a view that fails the strict schema, and drops a bad message', () => {
    const bad = JSON.stringify({ ...old, view: { ...view, extra: 1 } });
    expect(downgradeDisplayMessage(bad, 1)).toEqual(old);
    expect(downgradeDisplayMessage(JSON.stringify({ ...old, sound: 'x' }), 1)).toBeNull();
  });
});
