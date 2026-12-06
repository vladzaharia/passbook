import { describe, expect, it } from 'vitest';
import {
  DISPLAY_MESSAGE_MAX_BYTES,
  DisplayMessageSchema,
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
      screenInfo: { rev: '0123456789abcdef', media: [], passes: [], more: 0, ways: [] },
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
  it('stays strict about its own keys and bounds the level', () => {
    expect(DisplayMessageSchema.safeParse({ ...old, token: 'x' }).success).toBe(false);
    expect(DisplayMessageSchema.safeParse({ ...old, level: 0 }).success).toBe(false);
    expect(DisplayMessageSchema.safeParse({ ...old, level: 10 }).success).toBe(false);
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
