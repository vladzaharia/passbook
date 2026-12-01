import { describe, expect, it } from 'vitest';
import {
  type AvailableRegions,
  type Division,
  type DivisionRect,
  divisionFromLayout,
  type Posture,
  type ResolvedArrangement,
  resolveArrangement,
} from './scan-arrangement-resolve.ts';
import { acceptsArrangementKey, pickArrangement } from './scan-arrangements.ts';

const BOTH = ['phone', 'operator'];
const box = (width: number, height: number, outer = true): AvailableRegions => ({
  main: { available: true, width, height },
  outer: { available: outer },
  external: { available: false },
});
const mainOf = (r: ResolvedArrangement) =>
  r.main.mode === 'panes'
    ? `panes:${r.main.paneA}/${r.main.paneB}`
    : `${r.main.mode}:${r.main.role}`;
const run = (
  key: string,
  posture: Posture,
  regions: AvailableRegions,
  division?: Division | null,
  surfaces = BOTH,
) => resolveArrangement(key, posture, regions, surfaces, 'foldable', { division });

describe('the fold as the shell reports it', () => {
  it('a portrait book fold halves the width, not the longer side', () => {
    // 1012x1280 with a vertical hinge: two 506x1280 panes, under the Operator floor.
    const r = run('auto', 'half-folded', box(1012, 1280), { axis: 'x', at: 506 });
    expect(r.main).toEqual({ mode: 'span', role: 'scanner', division: { axis: 'x', at: 506 } });
    expect(r.reasons.main).toEqual(['operator-too-small']);
  });
  it('a landscape fold with a horizontal hinge keeps the Operator in the lower pane', () => {
    const r = run('auto', 'half-folded', box(1280, 1012), { axis: 'y', at: 506 });
    expect(mainOf(r)).toBe('panes:scanner/operator');
    expect(r.reasons).toEqual({});
  });
  it('takes the hinge gap out of the second pane', () => {
    expect(mainOf(run('split', 'unfolded', box(1300, 800), { axis: 'x', at: 640, gap: 10 }))).toBe(
      'panes:scanner/operator',
    );
    expect(mainOf(run('split', 'unfolded', box(1300, 800), { axis: 'x', at: 660, gap: 10 }))).toBe(
      'span:scanner',
    );
  });
  it('treats a main without a reported division as seamless, never guessing a hinge', () => {
    expect(mainOf(run('auto', 'half-folded', box(1400, 900)))).toBe('whole:auto');
    expect(mainOf(run('auto', 'half-folded', box(1400, 900), null))).toBe('whole:auto');
  });
  it('maps an empty rect to no division', () => {
    expect(divisionFromLayout({ x: 0, y: 0, width: 0, height: 0 })).toBeNull();
  });
  it('maps layout.division rects, vertical and horizontal', () => {
    const rect = (x: number, y: number, width: number, height: number): DivisionRect => ({
      x,
      y,
      width,
      height,
    });
    expect(divisionFromLayout(rect(540, 0, 34, 720))).toEqual({ axis: 'x', at: 540, gap: 34 });
    expect(divisionFromLayout(rect(0, 506, 1280, 0))).toEqual({ axis: 'y', at: 506, gap: 0 });
    expect(divisionFromLayout(rect(0, 400, 1000, 24))).toEqual({ axis: 'y', at: 400, gap: 24 });
  });
});

describe('two roles on a seamless main', () => {
  const split = (w: number, h: number) => run('split', 'unfolded', box(w, h), null);
  it('needs the Operator minimum beside the Scanner minimum, not two equal halves', () => {
    expect(mainOf(split(960, 480))).toBe('panes:scanner/operator');
    const tight = split(959, 900);
    expect(mainOf(tight)).toBe('whole:scanner');
    expect(tight.reasons.main).toEqual(['operator-too-small']);
    expect(mainOf(split(1400, 479))).toBe('whole:scanner');
  });
  it('resolves split on an 11-inch tablet in landscape but not in portrait', () => {
    expect(mainOf(split(1194, 834))).toBe('panes:scanner/operator');
    expect(mainOf(split(834, 1194))).toBe('whole:scanner');
  });
  it('treats an unknown size as not fitting', () => {
    const r = run('split', 'unfolded', { main: { available: true } }, null);
    expect(r.reasons.main).toEqual(['operator-too-small']);
  });
});

describe('a role that spans the hinge', () => {
  // Surface Duo class, double portrait: two 540x720 panes.
  const duo = (key: string, surfaces = BOTH) =>
    run(key, 'unfolded', box(1080, 720), { axis: 'x', at: 540 }, surfaces);
  it('gives Operator inside and Customer outside under operator-customer', () => {
    const r = duo('operator-customer');
    expect(r.main).toEqual({
      mode: 'span',
      role: 'operator',
      division: { axis: 'x', at: 540 },
    });
    expect(r.outer).toEqual({ role: 'customer', state: 'active' });
    expect(r.reasons).toEqual({});
  });
  it('spans inside by the same floor', () => {
    expect(mainOf(duo('inside'))).toBe('span:auto');
    expect(mainOf(duo('outside'))).toBe('span:auto');
  });
  it('never makes split span the Operator; its Scanner alone keeps off the hinge', () => {
    expect(duo('split').main).toEqual({
      mode: 'span',
      role: 'scanner',
      division: { axis: 'x', at: 540 },
    });
  });
  it('lets a spanning Scanner stand without the desk grant', () => {
    const r = duo('split', ['phone']);
    expect(r.main).toMatchObject({ mode: 'span', role: 'scanner' });
    expect(r.reasons.main).toEqual(['operator-not-allowed']);
  });
  it('measures the span without the hinge gap', () => {
    const r = (w: number) =>
      mainOf(run('operator-customer', 'unfolded', box(w, 700), { axis: 'x', at: 300, gap: 34 }));
    expect(r(674)).toBe('span:operator');
    expect(r(673)).toBe('span:scanner');
  });
  it('does not span without the Operator grant or when the whole screen is too small', () => {
    const noOp = duo('operator-customer', ['phone']);
    expect(mainOf(noOp)).toBe('span:scanner');
    expect(noOp.reasons.main).toEqual(['operator-not-allowed']);
    const small = run('operator-customer', 'unfolded', box(600, 600), { axis: 'x', at: 300 });
    expect(mainOf(small)).toBe('span:scanner');
    expect(small.reasons.main).toEqual(['operator-too-small']);
  });
  it('keeps the Operator in one pane when that pane meets the floor', () => {
    expect(
      mainOf(run('operator-customer', 'unfolded', box(1400, 900), { axis: 'x', at: 700 })),
    ).toBe('span:operator');
  });
});

describe('absent optional regions', () => {
  it('stay silent even when the plan lacks the Customer display', () => {
    const r = resolveArrangement('auto', 'unfolded', box(400, 800, false), BOTH, 'phone', {
      customerAllowed: false,
    });
    expect(r.reasons).toEqual({});
    expect([r.outer.role, r.external.role]).toEqual(['off', 'off']);
  });
  it('report the plan only for a display that is there', () => {
    const r = resolveArrangement('auto', 'unfolded', box(400, 800, true), BOTH, 'foldable', {
      customerAllowed: false,
    });
    expect(r.reasons).toEqual({ outer: ['customer-not-allowed'] });
  });
});

describe('retired preset keys', () => {
  const aliases = { 'old-split': 'split' };
  it('resolve to their replacement without an unknown-preset reason', () => {
    const r = resolveArrangement('old-split', 'unfolded', box(1194, 834), BOTH, 'tablet', {
      aliases,
    });
    expect(r.key).toBe('split');
    expect(r.reasons).toEqual({});
  });
  it('are accepted on write beside live keys, and nothing else is', () => {
    expect(acceptsArrangementKey('old-split', aliases)).toBe(true);
    expect(acceptsArrangementKey('split', aliases)).toBe(true);
    expect(acceptsArrangementKey('nope', aliases)).toBe(false);
    expect(acceptsArrangementKey('old-split')).toBe(false);
  });
});

describe('pickArrangement', () => {
  it('takes device, then admin, then setup, then auto, skipping unknown keys', () => {
    expect(pickArrangement({ device: 'inside', admin: 'split', setup: 'outside' })).toEqual({
      key: 'inside',
      source: 'device',
    });
    expect(pickArrangement({ device: 'gone', admin: 'split', setup: 'outside' })).toEqual({
      key: 'split',
      source: 'admin',
    });
    expect(pickArrangement({ admin: 'gone', setup: 'outside' })).toEqual({
      key: 'outside',
      source: 'setup',
    });
    expect(pickArrangement({ setup: 'gone' })).toEqual({ key: 'auto', source: 'auto' });
  });
  it('maps a retired key to its replacement', () => {
    expect(pickArrangement({ admin: 'old-split' }, { 'old-split': 'split' })).toEqual({
      key: 'split',
      source: 'admin',
    });
  });
});
