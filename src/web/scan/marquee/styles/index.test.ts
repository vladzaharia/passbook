import { describe, expect, it } from 'vitest';
import { CUSTOMER_COPY } from '../../../../shared/copy/scan-customer.ts';
import type { ScreenTone } from '../../result/screen-look.ts';
import type { MarqueeExtras } from '../presets/types.ts';
import { resolveVerdict, VSLOTS, VSTYLES, type VSlot } from './index.ts';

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
  it('idle tones resolve to no verdict slot', () => {
    expect(resolveVerdict('v2', 'ready', {})).toBeNull();
  });
});
