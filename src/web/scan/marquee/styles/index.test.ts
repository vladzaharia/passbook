import { describe, expect, it } from 'vitest';
import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import type { ScreenTone } from '../../result/screen-look.ts';
import type { MarqueeExtras } from '../presets/types.ts';
import { resolveVerdict, VSLOTS, type VSlot, VSTYLES } from './index.ts';

const CASE: Record<VSlot, [ScreenTone, MarqueeExtras]> = {
  in: ['accepted', {}],
  out: ['checkedOut', {}],
  value: ['accepted', { receipt: { label: 'Paid', value: '$12.00' } }],
  partial: ['accepted', { partial: true }],
  hold: ['attention', { hold: true }],
  desk: ['rejected', {}],
  offline: ['offline', {}],
};

describe('verdict style map', () => {
  for (const style of VSTYLES) {
    for (const slot of VSLOTS) {
      it(`${style} ${slot}`, () => {
        const [tone, x] = CASE[slot];
        const r = resolveVerdict(style, tone, x);
        expect(r?.slot).toBe(slot);
        expect(r?.word).toBeTruthy();
        if (slot === 'offline') expect(r?.glyph).toBe('dots');
        else if (style === 'v9') expect(r?.glyph).toBeNull();
        else expect(r?.glyph).toBeTruthy();
      });
    }
  }
  it('V5 uses the first name only and falls back without one', () => {
    expect(resolveVerdict('v5', 'accepted', { person: 'Priya Nair' })?.word).toBe('Welcome, Priya');
    expect(resolveVerdict('v5', 'accepted', {})?.word).toBe('Welcome');
  });
  it('V3 names the desk side only when routed and staffed', () => {
    expect(resolveVerdict('v3', 'rejected', { deskRoute: 'r' })?.word).toBe('Desk on your right');
    expect(resolveVerdict('v3', 'rejected', { deskRoute: 'r', staffed: false })?.word).toBe(
      CUSTOMER_COPY.calmDesk,
    );
    expect(resolveVerdict('v3', 'rejected', {})?.word).toBe(CUSTOMER_COPY.refusedLine);
  });
  it('V3 turns the word and arrow with the route', () => {
    const r = resolveVerdict('v3', 'accepted', { route: 'r', lane: 'Lane 2' });
    expect(r).toMatchObject({ word: 'Go right', route: 'r', sub: 'Lane 2' });
  });
  it('hold carries no sub and offline keeps system words', () => {
    expect(resolveVerdict('v6', 'attention', { hold: true, lane: 'Lane 2' })?.sub).toBeUndefined();
    expect(resolveVerdict('v7', 'failed', {})?.glyph).toBe('dots');
  });
  it('V3 arrow mode: the word, arrow and route name the same side', () => {
    for (const [route, word] of [
      ['l', 'Go left'],
      ['r', 'Go right'],
      ['a', 'Go ahead'],
    ] as const) {
      const r = resolveVerdict('v3', 'accepted', { route });
      expect(r).toMatchObject({ word, route, glyph: 'go' });
      expect(r?.rail).toBeUndefined();
    }
    expect(resolveVerdict('v3', 'accepted', {})).toMatchObject({ word: 'Go ahead', route: 'a' });
    expect(resolveVerdict('v3', 'rejected', { deskRoute: 'l' })).toMatchObject({
      word: 'Desk on your left',
      route: 'l',
      glyph: 'go',
    });
  });
  it('V3 rail mode: one message and the lit side is the route', () => {
    for (const [route, rail] of [
      ['l', 'l'],
      ['r', 'r'],
      ['a', undefined],
    ] as const) {
      const r = resolveVerdict('v3', 'accepted', { route, routeStyle: 'rail' });
      expect(r).toMatchObject({ word: 'Go ahead', glyph: 'check', rail });
      expect(r?.route).toBeUndefined();
    }
    expect(resolveVerdict('v3', 'rejected', { deskRoute: 'r', routeStyle: 'rail' })).toMatchObject({
      word: CUSTOMER_COPY.refusedLine,
      rail: 'r',
    });
    expect(
      resolveVerdict('v3', 'rejected', { deskRoute: 'r', routeStyle: 'rail', staffed: false })
        ?.rail,
    ).toBeUndefined();
  });
  it('only V3 routes: no other style carries an arrow or a rail', () => {
    for (const style of VSTYLES.filter((v) => v !== 'v3')) {
      const r = resolveVerdict(style, 'accepted', { route: 'l', routeStyle: 'rail' });
      expect(r?.route).toBeUndefined();
      expect(r?.rail).toBeUndefined();
    }
  });
  it('hold is a hand with a One moment kicker unless the word already says it', () => {
    for (const style of VSTYLES) {
      const r = resolveVerdict(style, 'attention', { hold: true });
      if (style !== 'v9') expect(r?.glyph).toBe('hand');
      expect(r?.kicker !== undefined).toBe(!r?.word.startsWith('One moment'));
    }
    expect(resolveVerdict('v1', 'attention', { hold: true })).toMatchObject({
      word: 'Already in',
      kicker: 'One moment',
    });
  });
  it('a desk call never resolves to the hold words or glyph', () => {
    for (const style of VSTYLES) {
      const desk = resolveVerdict(style, 'rejected', {});
      const hold = resolveVerdict(style, 'attention', { hold: true });
      expect(desk?.slot).toBe('desk');
      expect(desk?.word).not.toBe(hold?.word);
      if (style !== 'v9') expect(desk?.glyph).not.toBe(hold?.glyph);
    }
  });
  it('idle tones resolve to no verdict slot', () => {
    expect(resolveVerdict('v2', 'ready', {})).toBeNull();
  });
  it('says the words it is given, not the style default', () => {
    const words = { in: 'Welcome in', out: 'Bye', hold: 'Wait', desk: 'Help here' };
    expect(resolveVerdict('v2', 'accepted', { words })?.word).toBe('Welcome in');
    expect(resolveVerdict('v2', 'checkedOut', { words })?.word).toBe('Bye');
    expect(resolveVerdict('v2', 'attention', { hold: true, words })?.word).toBe('Wait');
    expect(resolveVerdict('v2', 'rejected', { words })?.word).toBe('Help here');
    expect(resolveVerdict('v2', 'accepted', {})?.word).toBe('Go');
  });
});
