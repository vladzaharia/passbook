import { describe, expect, it } from 'vitest';
import {
  type AvailableRegions,
  type Division,
  type DivisionRect,
  divisionFromLayout,
  type Posture,
  type ResolvedArrangement,
  resolveArrangement,
  resolveConsoleRegion,
} from './scan-arrangement-resolve.ts';
import { acceptsArrangementKey, PRESETS, pickArrangement, ROLES } from './scan-arrangements.ts';
import { CONSOLE_MIN_WIDTH } from './scan-surfaces.ts';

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
    expect(mainOf(run('split', 'unfolded', box(1810, 800), { axis: 'x', at: 900, gap: 10 }))).toBe(
      'panes:scanner/operator',
    );
    // The Operator takes the pane that holds it; the Scanner sits in the other.
    expect(mainOf(run('split', 'unfolded', box(1810, 800), { axis: 'x', at: 910, gap: 10 }))).toBe(
      'panes:operator/scanner',
    );
    expect(mainOf(run('split', 'unfolded', box(1200, 800), { axis: 'x', at: 600, gap: 10 }))).toBe(
      'span:scanner',
    );
    // The other pane under the Scanner minimum stays off.
    expect(mainOf(run('split', 'unfolded', box(1000, 800), { axis: 'x', at: 900 }))).toBe(
      'panes:operator/off',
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
    expect(mainOf(split(1220, 480))).toBe('panes:scanner/operator');
    const tight = split(1219, 900);
    expect(mainOf(tight)).toBe('whole:operator');
    expect(tight.reasons.main).toEqual(['split-too-small']);
    expect(mainOf(split(1400, 479))).toBe('whole:scanner');
  });
  it('falls back to the whole Operator, else the Scanner, when the pair does not fit', () => {
    expect(mainOf(split(1000, 1194))).toBe('whole:operator');
    expect(mainOf(split(1366, 1024))).toBe('panes:scanner/operator');
    expect(mainOf(split(600, 1194))).toBe('whole:scanner');
    const noOp = run('split', 'unfolded', box(1000, 1194), null, ['phone']);
    expect([mainOf(noOp), noOp.reasons.main]).toEqual(['whole:scanner', ['operator-not-allowed']]);
  });
  it('gives a region under 900 the Scanner and a foldable inner screen the Operator', () => {
    expect(mainOf(run('operator-customer', 'unfolded', box(899, 900), null))).toBe('whole:scanner');
    expect(mainOf(run('operator-customer', 'unfolded', box(900, 900), null))).toBe(
      'whole:operator',
    );
    expect(mainOf(run('operator-customer', 'unfolded', box(950, 840), null))).toBe(
      'whole:operator',
    );
    expect(mainOf(run('operator-customer', 'unfolded', box(1032, 884), null))).toBe(
      'whole:operator',
    );
  });
  it('yields no Operator under CONSOLE_MIN_WIDTH from any preset, posture or plan', () => {
    for (const p of PRESETS)
      for (const posture of ['unknown', 'unfolded', 'half-folded', 'folded'] as Posture[])
        for (const w of [320, 590, CONSOLE_MIN_WIDTH - 1]) {
          const r = run(p.key, posture, box(w, 1200), null);
          expect(JSON.stringify(r.main)).not.toContain('operator');
        }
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
  it('gives a spanning Scanner inside and Customer outside under operator-customer', () => {
    const r = duo('operator-customer');
    expect(r.main).toEqual({
      mode: 'span',
      role: 'scanner',
      division: { axis: 'x', at: 540 },
    });
    expect(r.outer).toEqual({ role: 'customer', state: 'active' });
    expect(r.reasons).toEqual({ main: ['operator-too-small'] });
  });
  it('never spans inside, outside or main-external: auto becomes a concrete role first', () => {
    for (const key of ['inside', 'outside', 'main-external']) {
      const r = duo(key);
      expect(mainOf(r)).toBe('span:scanner');
      expect(r.reasons.main).toEqual(['operator-too-small']);
    }
  });
  it('gives inside a spanning Scanner and the grant reason when the desk is not granted', () => {
    for (const box_ of [box(1080, 720), box(2000, 900)]) {
      const r = run('inside', 'unfolded', box_, { axis: 'x', at: 1000 }, ['phone']);
      expect([mainOf(r), r.reasons.main]).toEqual(['span:scanner', ['operator-not-allowed']]);
    }
  });
  it('puts auto in a pane as the Operator when one holds it', () => {
    expect(mainOf(run('outside', 'unfolded', box(2000, 900), { axis: 'x', at: 1000 }))).toBe(
      'panes:operator/off',
    );
  });
  it('never leaves the Operator or an unresolved auto spanning a hinge, for any preset', () => {
    const sizes = [
      [400, 800],
      [1080, 720],
      [1280, 1012],
      [1012, 1280],
      [1500, 800],
      [2000, 900],
      [1900, 480],
    ] as const;
    for (const p of PRESETS)
      for (const [w, h] of sizes)
        for (const division of [
          { axis: 'x', at: Math.round(w / 2) },
          { axis: 'x', at: Math.round(w / 3), gap: 20 },
          { axis: 'y', at: Math.round(h / 2) },
        ] as const)
          for (const surfaces of [BOTH, ['phone']])
            for (const posture of ['half-folded', 'unfolded'] as Posture[]) {
              const { main } = run(p.key, posture, box(w, h), division, surfaces);
              if (main.mode === 'span') expect(['scanner']).toContain(main.role);
              const used = main.mode === 'panes' ? [main.paneA, main.paneB] : [main.role];
              expect(used).not.toContain('auto');
            }
  });
  it('spans the Operator again when the role flag flips in a copy of ROLES', () => {
    const roles = {
      ...ROLES,
      operator: { ...ROLES.operator, spansHinge: true },
      auto: { ...ROLES.auto, spansHinge: true },
    };
    const r = resolveArrangement(
      'operator-customer',
      'unfolded',
      box(1080, 720),
      BOTH,
      'foldable',
      { division: { axis: 'x', at: 540 }, roles },
    );
    expect(r.main).toEqual({ mode: 'span', role: 'operator', division: { axis: 'x', at: 540 } });
    expect(r.reasons).toEqual({});
    const i = resolveArrangement('inside', 'unfolded', box(1080, 720), BOTH, 'foldable', {
      division: { axis: 'x', at: 540 },
      roles,
    });
    expect(mainOf(i)).toBe('span:auto');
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
    const spanning = {
      division: { axis: 'x', at: 300, gap: 34 },
      roles: { ...ROLES, operator: { ...ROLES.operator, spansHinge: true } },
    } as const;
    const flipped = (w: number) =>
      mainOf(
        resolveArrangement(
          'operator-customer',
          'unfolded',
          box(w, 700),
          BOTH,
          'foldable',
          spanning,
        ),
      );
    expect(flipped(934)).toBe('span:operator');
    expect(flipped(933)).toBe('span:scanner');
    expect(r(934)).toBe('span:scanner');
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
    const at = (w: number, h: number, x: number) =>
      mainOf(run('operator-customer', 'unfolded', box(w, h), { axis: 'x', at: x }));
    expect(at(2000, 900, 1000)).toBe('panes:operator/off');
    expect(at(1900, 480, 900)).toBe('panes:operator/off');
    // The second pane takes it when the first is too narrow.
    expect(at(1300, 600, 400)).toBe('panes:off/operator');
    expect(at(1300, 479, 400)).toBe('span:scanner');
  });
});

describe('the Console region on every resize', () => {
  it('is the Operator from CONSOLE_MIN_WIDTH wide and the Scanner under it', () => {
    expect(CONSOLE_MIN_WIDTH).toBe(900);
    for (const width of [900, 1000])
      expect(resolveConsoleRegion({ width, height: 480 })).toEqual({
        role: 'operator',
        pane: 'whole',
      });
    expect(resolveConsoleRegion({ width: 899, height: 480 })).toEqual({
      role: 'scanner',
      reason: 'operator-too-small',
    });
    expect(resolveConsoleRegion({ width: 900, height: 479 }).role).toBe('scanner');
    expect(resolveConsoleRegion({}).role).toBe('scanner');
  });
  it('needs the desk grant', () => {
    expect(resolveConsoleRegion({ width: 1200, height: 800 }, { operatorAllowed: false })).toEqual({
      role: 'scanner',
      reason: 'operator-not-allowed',
    });
  });
  it('tests each pane of a hinge, never the span', () => {
    const hinge = { axis: 'x', at: 540 } as const;
    expect(resolveConsoleRegion({ width: 1080, height: 720 }, { division: hinge }).role).toBe(
      'scanner',
    );
    expect(
      resolveConsoleRegion({ width: 1500, height: 720 }, { division: { axis: 'x', at: 900 } }).role,
    ).toBe('operator');
    expect(
      resolveConsoleRegion(
        { width: 1500, height: 720 },
        { division: { axis: 'x', at: 590, gap: 10 } },
      ).role,
    ).toBe('operator');
    expect(
      resolveConsoleRegion(
        { width: 1500, height: 720 },
        { division: { axis: 'x', at: 590, gap: 11 } },
      ).role,
    ).toBe('scanner');
  });
  it('spans only when the flag says so', () => {
    const roles = { ...ROLES, operator: { ...ROLES.operator, spansHinge: true } };
    expect(
      resolveConsoleRegion(
        { width: 1080, height: 720 },
        { division: { axis: 'x', at: 540 }, roles },
      ),
    ).toEqual({ role: 'operator', pane: 'span' });
  });
  it('says which pane holds the Operator', () => {
    const wide = { width: 2000, height: 720 };
    expect(resolveConsoleRegion(wide, { division: { axis: 'x', at: 1000 } }).pane).toBe('A');
    expect(
      resolveConsoleRegion(wide, { division: { axis: 'x', at: 1000 }, prefer: 'B' }).pane,
    ).toBe('B');
    expect(resolveConsoleRegion(wide, { division: { axis: 'x', at: 400 } }).pane).toBe('B');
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
    const r = resolveArrangement('old-split', 'unfolded', box(1366, 1024), BOTH, 'tablet', {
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
