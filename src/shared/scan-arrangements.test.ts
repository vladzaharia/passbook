import { describe, expect, it } from 'vitest';
import {
  type AvailableRegions,
  PRESETS,
  type Posture,
  resolveArrangement,
} from './scan-arrangements.ts';

type Reason = 'outer-unavailable' | 'external-unavailable' | undefined;
/** Per availability (outer, external): TT, TF, FT, FF. Cells are [outer role, external role, reason]. */
type Cells = [
  [string, string, Reason],
  [string, string, Reason],
  [string, string, Reason],
  [string, string, Reason],
];
const COMBOS: [boolean, boolean][] = [
  [true, true],
  [true, false],
  [false, true],
  [false, false],
];
const X = 'external-unavailable';
const O = 'outer-unavailable';

// Literal expectations from design §9.2 and §9.3.
const UNFOLDED: Record<string, Cells> = {
  auto: [
    ['customer', 'customer', undefined],
    ['customer', 'off', undefined],
    ['off', 'customer', undefined],
    ['off', 'off', undefined],
  ],
  split: [
    ['off', 'customer', undefined],
    ['off', 'off', X],
    ['off', 'customer', undefined],
    ['off', 'off', X],
  ],
  'operator-customer': [
    ['customer', 'customer', undefined],
    ['customer', 'off', X],
    ['off', 'customer', O],
    ['off', 'off', O],
  ],
  'scanner-customer': [
    ['customer', 'customer', undefined],
    ['customer', 'off', X],
    ['off', 'customer', O],
    ['off', 'off', O],
  ],
  inside: [
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
  ],
  outside: [
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
  ],
  'main-external': [
    ['off', 'customer', undefined],
    ['off', 'off', X],
    ['off', 'customer', undefined],
    ['off', 'off', X],
  ],
};
// Folded: only the cover is in use, so `outer` is always off.
const FOLDED: Record<string, Cells> = {
  auto: [
    ['off', 'customer', undefined],
    ['off', 'off', undefined],
    ['off', 'customer', undefined],
    ['off', 'off', undefined],
  ],
  split: [
    ['off', 'customer', undefined],
    ['off', 'off', X],
    ['off', 'customer', undefined],
    ['off', 'off', X],
  ],
  'operator-customer': [
    ['off', 'customer', undefined],
    ['off', 'off', X],
    ['off', 'customer', undefined],
    ['off', 'off', X],
  ],
  'scanner-customer': [
    ['off', 'customer', undefined],
    ['off', 'off', X],
    ['off', 'customer', undefined],
    ['off', 'off', X],
  ],
  inside: [
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
  ],
  outside: [
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
    ['off', 'off', undefined],
  ],
  'main-external': [
    ['off', 'customer', undefined],
    ['off', 'off', X],
    ['off', 'customer', undefined],
    ['off', 'off', X],
  ],
};
// `main` per posture: whole:<role> or panes:<paneA>/<paneB>.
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
    'half-folded': 'panes:scanner/off',
  },
  inside: { folded: 'whole:scanner', unfolded: 'whole:auto', 'half-folded': 'panes:auto/off' },
  outside: { folded: 'whole:scanner', unfolded: 'whole:auto', 'half-folded': 'panes:auto/off' },
  'main-external': {
    folded: 'whole:scanner',
    unfolded: 'whole:auto',
    'half-folded': 'panes:auto/off',
  },
};
const mainOf = (r: ReturnType<typeof resolveArrangement>) =>
  r.main.mode === 'whole' ? `whole:${r.main.role}` : `panes:${r.main.paneA}/${r.main.paneB}`;
const regions = (outer: boolean, external: boolean): AvailableRegions => ({
  main: { available: true },
  outer: { available: outer },
  external: { available: external },
});

describe('resolveArrangement table', () => {
  it('covers every preset in the registry', () => {
    expect(PRESETS.map((p) => p.key)).toEqual(Object.keys(MAIN));
  });
  for (const key of Object.keys(MAIN)) {
    for (const posture of ['folded', 'unfolded', 'half-folded'] as Posture[]) {
      it(`${key} ${posture}`, () => {
        const cells = (posture === 'folded' ? FOLDED : UNFOLDED)[key] as Cells;
        COMBOS.forEach(([o, e], i) => {
          const r = resolveArrangement(
            key,
            posture,
            regions(o, e),
            ['phone', 'operator'],
            'foldable',
          );
          const [outer, external, reason] = cells[i] as [string, string, Reason];
          expect({
            main: mainOf(r),
            outer: r.outer,
            external: r.external,
            reason: r.reason,
          }).toEqual({
            main: (MAIN[key] as Record<string, string>)[posture],
            outer,
            external,
            reason,
          });
        });
      });
    }
  }
});

describe('resolveArrangement fallbacks', () => {
  const all = regions(true, true);
  it('treats unknown posture as unfolded', () => {
    expect(
      mainOf(
        resolveArrangement('operator-customer', 'unknown', all, ['phone', 'operator'], 'tablet'),
      ),
    ).toBe('whole:operator');
  });
  it('never gives a phone the Operator under auto, even with a division', () => {
    const r = resolveArrangement('auto', 'half-folded', all, ['phone', 'operator'], 'phone');
    expect(mainOf(r)).toBe('panes:scanner/off');
    expect(
      mainOf(resolveArrangement('auto', 'unfolded', all, ['phone', 'operator'], 'phone')),
    ).toBe('whole:scanner');
  });
  it('splits auto on a division and uses the width rule without one', () => {
    expect(
      mainOf(
        resolveArrangement('auto', 'unfolded', all, ['phone', 'operator'], 'foldable', {
          division: true,
        }),
      ),
    ).toBe('panes:scanner/operator');
    expect(
      mainOf(
        resolveArrangement('auto', 'half-folded', all, ['phone', 'operator'], 'foldable', {
          division: false,
        }),
      ),
    ).toBe('panes:auto/off');
  });
  it('falls back to the Handheld when the plan lacks the Operator', () => {
    for (const key of ['operator-customer', 'split']) {
      const r = resolveArrangement(key, 'unfolded', all, ['phone'], 'tablet');
      expect(mainOf(r)).toBe('whole:scanner');
      expect(r.reason).toBe('operator-not-allowed');
    }
    expect(resolveArrangement('auto', 'half-folded', all, ['phone'], 'foldable').reason).toBe(
      'operator-not-allowed',
    );
  });
  it('falls back when main is under 640x480', () => {
    const small = { ...all, main: { available: true, width: 639, height: 900 } };
    const r = resolveArrangement(
      'operator-customer',
      'unfolded',
      small,
      ['phone', 'operator'],
      'foldable',
    );
    expect(mainOf(r)).toBe('whole:scanner');
    expect(r.reason).toBe('operator-too-small');
    const fits = { ...all, main: { available: true, width: 640, height: 480 } };
    expect(
      mainOf(
        resolveArrangement(
          'operator-customer',
          'unfolded',
          fits,
          ['phone', 'operator'],
          'foldable',
        ),
      ),
    ).toBe('whole:operator');
  });
  it('drops Customer when the plan lacks it', () => {
    const r = resolveArrangement('scanner-customer', 'unfolded', all, ['phone'], 'foldable', {
      customerAllowed: false,
    });
    expect([r.outer, r.external, r.reason]).toEqual(['off', 'off', 'customer-not-allowed']);
  });
  it('never puts an input role on a secondary display', () => {
    for (const p of PRESETS) {
      const r = resolveArrangement(p.key, 'unfolded', all, ['phone', 'operator'], 'foldable');
      expect(['customer', 'off']).toContain(r.outer);
      expect(['customer', 'off']).toContain(r.external);
    }
  });
  it('resolves an unknown key (a newer server) to auto', () => {
    const r = resolveArrangement('triple-fold', 'unfolded', all, ['phone', 'operator'], 'foldable');
    const auto = resolveArrangement('auto', 'unfolded', all, ['phone', 'operator'], 'foldable');
    expect(r).toEqual({ ...auto, reason: 'unknown-preset' });
    expect(resolveArrangement(null, 'unfolded', all, ['phone'], 'phone').key).toBe('auto');
  });
});
