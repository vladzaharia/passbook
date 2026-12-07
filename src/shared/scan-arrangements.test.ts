import { describe, expect, it } from 'vitest';
import {
  type AvailableRegions,
  type Posture,
  type ResolveContext,
  type ResolvedArrangement,
  resolveArrangement,
} from './scan-arrangement-resolve.ts';
import { type ArrangementPreset, type DeviceKind, PRESETS } from './scan-arrangements.ts';
import { CONSOLE_MIN_WIDTH } from './scan-surfaces.ts';

const BOTH = ['phone', 'operator'];
const O = { outer: ['outer-unavailable'] };
const X = { external: ['external-unavailable'] };
type Tag = 'none' | 'O' | 'X';
type Cell = [outer: string, external: string, tag: Tag];
/** Per availability (outer, external): TT, TF, FT, FF. */
const COMBOS: [boolean, boolean][] = [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
];
const reasonsOf = (t: Tag) => (t === 'O' ? O : t === 'X' ? X : {});

// Literal expectations from design §9.2 and §9.3 (Customer role per region).
const OFFS: Cell[] = [
  ['off', 'off', 'none'],
  ['off', 'off', 'none'],
  ['off', 'off', 'none'],
  ['off', 'off', 'none'],
];
const UNFOLDED: Record<string, Cell[]> = {
  auto: [
    ['customer', 'customer', 'none'],
    ['customer', 'off', 'none'],
    ['off', 'customer', 'none'],
    ['off', 'off', 'none'],
  ],
  split: [
    ['off', 'customer', 'none'],
    ['off', 'off', 'none'],
    ['off', 'customer', 'none'],
    ['off', 'off', 'none'],
  ],
  'operator-customer': [
    ['customer', 'customer', 'none'],
    ['customer', 'off', 'none'],
    ['off', 'customer', 'O'],
    ['off', 'off', 'O'],
  ],
  'scanner-customer': [
    ['customer', 'customer', 'none'],
    ['customer', 'off', 'none'],
    ['off', 'customer', 'O'],
    ['off', 'off', 'O'],
  ],
  inside: OFFS,
  outside: OFFS,
  'main-external': [
    ['off', 'customer', 'none'],
    ['off', 'off', 'X'],
    ['off', 'customer', 'none'],
    ['off', 'off', 'X'],
  ],
};
UNFOLDED['operator-external'] = UNFOLDED['main-external'] as Cell[];
UNFOLDED['scanner-external'] = UNFOLDED['main-external'] as Cell[];
// Folded: only the cover is in use, so `outer` is always off and silent.
const COVER: Cell[] = [
  ['off', 'customer', 'none'],
  ['off', 'off', 'none'],
  ['off', 'customer', 'none'],
  ['off', 'off', 'none'],
];
const FOLDED: Record<string, Cell[]> = {
  auto: COVER,
  split: COVER,
  'operator-customer': COVER,
  'scanner-customer': COVER,
  inside: OFFS,
  outside: OFFS,
  'main-external': UNFOLDED['main-external'] as Cell[],
  'operator-external': UNFOLDED['main-external'] as Cell[],
  'scanner-external': UNFOLDED['main-external'] as Cell[],
};
// `main` on a 1000x1200 box, half-folded across a horizontal hinge at 600 (two 1000x600 panes):
// whole:<role>, panes:<paneA>/<paneB> or span:<role>.
const HINGE: ResolveContext = { division: { axis: 'y', at: 600 } };
const MAIN: Record<string, Record<string, string>> = {
  auto: {
    folded: 'whole:scanner',
    unfolded: 'whole:auto',
    'half-folded': 'panes:scanner/operator',
  },
  split: {
    folded: 'whole:scanner',
    unfolded: 'panes:scanner/operator',
    'half-folded': 'panes:scanner/operator',
  },
  'operator-customer': {
    folded: 'whole:scanner',
    unfolded: 'whole:operator',
    'half-folded': 'panes:operator/off',
  },
  'scanner-customer': {
    folded: 'whole:scanner',
    unfolded: 'whole:scanner',
    'half-folded': 'span:scanner',
  },
  inside: { folded: 'whole:scanner', unfolded: 'whole:auto', 'half-folded': 'panes:operator/off' },
  outside: { folded: 'whole:scanner', unfolded: 'whole:auto', 'half-folded': 'panes:operator/off' },
  'main-external': {
    folded: 'whole:scanner',
    unfolded: 'whole:auto',
    'half-folded': 'panes:operator/off',
  },
  'operator-external': {
    folded: 'whole:scanner',
    unfolded: 'whole:operator',
    'half-folded': 'panes:operator/off',
  },
  'scanner-external': {
    folded: 'whole:scanner',
    unfolded: 'whole:scanner',
    'half-folded': 'span:scanner',
  },
};
const mainOf = (r: ResolvedArrangement) =>
  r.main.mode === 'panes'
    ? `panes:${r.main.paneA}/${r.main.paneB}`
    : `${r.main.mode}:${r.main.role}`;
const regions = (outer: boolean, external: boolean, w = 1000, h = 1200): AvailableRegions => ({
  main: { available: true, width: w, height: h },
  outer: { available: outer },
  external: { available: external },
});
const resolve = (
  key: string | null,
  posture: Posture,
  r: AvailableRegions,
  kind: DeviceKind = 'foldable',
  surfaces: string[] = BOTH,
  ctx: ResolveContext = {},
) => resolveArrangement(key, posture, r, surfaces, kind, ctx);
const all = regions(true, true);

describe('resolveArrangement table', () => {
  it('covers every preset in the registry', () => {
    expect(PRESETS.map((p) => p.key)).toEqual(Object.keys(MAIN));
  });
  for (const key of Object.keys(MAIN)) {
    for (const posture of ['folded', 'unknown', 'unfolded', 'half-folded'] as Posture[]) {
      it(`${key} ${posture}`, () => {
        const cells = (posture === 'folded' ? FOLDED : UNFOLDED)[key] as Cell[];
        const mainKey = posture === 'unknown' ? 'unfolded' : posture;
        COMBOS.forEach(([o, e], i) => {
          const r = resolve(
            key,
            posture,
            regions(o, e),
            'foldable',
            BOTH,
            posture === 'half-folded' ? HINGE : {},
          );
          const [outer, external, tag] = cells[i] as Cell;
          expect({
            main: mainOf(r),
            outer: r.outer.role,
            external: r.external.role,
            reasons: r.reasons,
          }).toEqual({
            main: (MAIN[key] as Record<string, string>)[mainKey],
            outer,
            external,
            // 1000 wide seamless: the pair needs CONSOLE_MIN_WIDTH + 320, so the split fits.
            reasons: reasonsOf(tag),
          });
        });
      });
    }
  }
});

// Phone 400x800 and tablet 1024x768 mains, per preset: [unfolded or unknown, half-folded]. The hinge splits
// the phone at 400 down and the tablet at 512 across.
const BY_KIND: Record<'phone' | 'tablet', Record<string, [string, string]>> = {
  phone: {
    auto: ['whole:scanner', 'span:scanner'],
    split: ['whole:scanner', 'span:scanner'],
    'operator-customer': ['whole:scanner', 'span:scanner'],
    'scanner-customer': ['whole:scanner', 'span:scanner'],
    inside: ['whole:auto', 'span:scanner'],
    outside: ['whole:auto', 'span:scanner'],
    'main-external': ['whole:auto', 'span:scanner'],
    'operator-external': ['whole:scanner', 'span:scanner'],
    'scanner-external': ['whole:scanner', 'span:scanner'],
  },
  tablet: {
    auto: ['whole:auto', 'span:scanner'],
    split: ['panes:scanner/operator', 'span:scanner'],
    'operator-customer': ['whole:operator', 'span:scanner'],
    'scanner-customer': ['whole:scanner', 'span:scanner'],
    inside: ['whole:auto', 'span:scanner'],
    outside: ['whole:auto', 'span:scanner'],
    'main-external': ['whole:auto', 'span:scanner'],
    'operator-external': ['whole:operator', 'span:scanner'],
    'scanner-external': ['whole:scanner', 'span:scanner'],
  },
};
describe('resolveArrangement by device kind', () => {
  for (const kind of ['phone', 'tablet'] as const) {
    const [w, h] = kind === 'phone' ? [400, 800] : [1024, 768];
    for (const [key, [whole, half]] of Object.entries(BY_KIND[kind])) {
      it(`${kind} ${key}`, () => {
        const r = regions(true, true, w, h);
        expect(mainOf(resolve(key, 'unfolded', r, kind))).toBe(whole);
        expect(mainOf(resolve(key, 'unknown', r, kind))).toBe(whole);
        const division = {
          axis: kind === 'phone' ? 'y' : 'x',
          at: kind === 'phone' ? 400 : 512,
        } as const;
        expect(mainOf(resolve(key, 'half-folded', r, kind, BOTH, { division }))).toBe(half);
      });
    }
  }
});

describe('resolveArrangement fallbacks', () => {
  it('falls back to the Scanner with a reason when the plan lacks the Operator', () => {
    for (const key of ['operator-customer', 'split']) {
      const flat = resolve(key, 'unfolded', all, 'tablet', ['phone']);
      expect(mainOf(flat)).toBe('whole:scanner');
      expect(flat.reasons.main).toEqual(['operator-not-allowed']);
      const half = resolve(key, 'half-folded', all, 'tablet', ['phone'], HINGE);
      expect(mainOf(half)).toBe(key === 'split' ? 'span:scanner' : 'span:scanner');
      expect(half.reasons.main).toEqual(['operator-not-allowed']);
    }
    expect(resolve('auto', 'half-folded', all, 'foldable', ['phone'], HINGE).reasons.main).toEqual([
      'operator-not-allowed',
    ]);
  });
  it('keeps the Operator floor at CONSOLE_MIN_WIDTH x 480, whole and seamless', () => {
    const at = (w: number, h?: number) =>
      resolve('operator-customer', 'unfolded', regions(true, false, w, h));
    expect(CONSOLE_MIN_WIDTH).toBe(640);
    expect(mainOf(at(639, 900))).toBe('whole:scanner');
    expect(mainOf(at(640, 480))).toBe('whole:operator');
    expect(mainOf(at(640, 479))).toBe('whole:scanner');
    expect(mainOf(at(899, 900))).toBe('whole:operator');
    expect(mainOf(at(900, 480))).toBe('whole:operator');
    const unknown = resolve('operator-customer', 'unfolded', {
      main: { available: true },
      outer: { available: true },
    });
    expect([mainOf(unknown), unknown.reasons.main]).toEqual([
      'whole:scanner',
      ['operator-too-small'],
    ]);
  });
  it('keeps Customer off a display under its 320x480 floor', () => {
    const r = resolve('operator-customer', 'unfolded', {
      main: { available: true, width: 1000, height: 800 },
      outer: { available: true, width: 274, height: 285 },
    });
    expect([r.outer.role, r.reasons.outer]).toEqual(['off', ['customer-too-small']]);
  });
  it('applies the Customer floor to a pending display too', () => {
    const r = resolve('operator-customer', 'unfolded', {
      main: { available: true, width: 1000, height: 800 },
      outer: { available: false, reason: 'needsCamera', width: 100, height: 100 },
    });
    expect([r.outer.role, r.reasons.outer]).toEqual(['off', ['customer-too-small']]);
  });
  it('lists every refusal per region', () => {
    const r = resolve('operator-customer', 'unfolded', regions(false, true), 'foldable', ['phone']);
    expect(r.reasons).toEqual({ main: ['operator-not-allowed'], outer: ['outer-unavailable'] });
  });
  it('keeps Customer pending while the OS offers the display only during capture', () => {
    const r = resolve('operator-customer', 'unfolded', {
      ...all,
      outer: { available: false, reason: 'needsCamera' },
    });
    expect(r.outer).toEqual({ role: 'customer', state: 'pending' });
    expect(r.reasons.outer).toEqual(['outer-needs-camera']);
    expect(mainOf(r)).toBe('whole:operator');
    const gone = resolve('operator-customer', 'unfolded', {
      ...all,
      outer: { available: false, reason: 'notOffered' },
    });
    expect([gone.outer.state, gone.reasons.outer]).toEqual(['off', ['outer-unavailable']]);
  });
  it('drops Customer when the plan lacks it, under auto and on a folded cover', () => {
    const noDisplay = { customerAllowed: false };
    const a = resolve('auto', 'unfolded', all, 'foldable', BOTH, noDisplay);
    expect([a.outer.role, a.external.role, a.reasons]).toEqual([
      'off',
      'off',
      { outer: ['customer-not-allowed'], external: ['customer-not-allowed'] },
    ]);
    const f = resolve('scanner-customer', 'folded', all, 'foldable', BOTH, noDisplay);
    expect([f.external.role, f.reasons]).toEqual(['off', { external: ['customer-not-allowed'] }]);
  });
  it('keeps the Handheld on a folded cover whatever the plan says', () => {
    const r = resolve('operator-customer', 'folded', all, 'foldable', ['phone']);
    expect(mainOf(r)).toBe('whole:scanner');
    expect(r.reasons).toEqual({});
  });
  it('never puts an input role on a secondary display', () => {
    for (const p of PRESETS) {
      const r = resolve(p.key, 'unfolded', all);
      expect(['customer', 'off']).toContain(r.outer.role);
      expect(['customer', 'off']).toContain(r.external.role);
    }
  });
  it('resolves an unknown key (a newer server) or an empty one to auto', () => {
    const auto = resolve('auto', 'unfolded', all);
    for (const key of ['triple-fold', '']) {
      expect(resolve(key, 'unfolded', all)).toEqual({
        ...auto,
        reasons: { preset: ['unknown-preset'] },
      });
    }
    expect(resolve(null, 'unfolded', all)).toEqual(auto);
  });
});

describe('a registered preset needs no resolver change', () => {
  const wall: ArrangementPreset = {
    key: 'wall',
    main: { role: 'operator' },
    outer: { role: 'customer', required: true },
    external: { role: 'off' },
    folded: 'operator',
    handheldKinds: ['tablet'],
  };
  const presets = [...PRESETS, wall];
  const run = (p: Posture, r: AvailableRegions, kind: DeviceKind, surfaces = BOTH) =>
    resolve('wall', p, r, kind, surfaces, { presets });
  it('resolves its main, secondary, kind and folded rows through the same gates', () => {
    const ok = run('unfolded', regions(true, false), 'phone');
    expect([ok.key, mainOf(ok), ok.outer]).toEqual([
      'wall',
      'whole:operator',
      { role: 'customer', state: 'active' },
    ]);
    expect(mainOf(run('unfolded', all, 'tablet'))).toBe('whole:scanner');
    const noOp = run('unfolded', all, 'phone', ['phone']);
    expect([mainOf(noOp), noOp.reasons.main]).toEqual(['whole:scanner', ['operator-not-allowed']]);
    const folded = run('folded', regions(true, true, 400, 800), 'phone');
    expect([mainOf(folded), folded.reasons.main]).toEqual([
      'whole:scanner',
      ['operator-too-small'],
    ]);
    expect(run('unfolded', regions(false, false), 'phone').reasons.outer).toEqual([
      'outer-unavailable',
    ]);
  });
  it('refuses an input role a data row puts on a secondary display', () => {
    const bad = { ...wall, key: 'bad', outer: { role: 'scanner' } } as unknown as ArrangementPreset;
    const r = resolve('bad', 'unfolded', all, 'phone', BOTH, { presets: [...PRESETS, bad] });
    expect(r.outer).toEqual({ role: 'off', state: 'off' });
  });
});
