import { describe, expect, it } from 'vitest';
import { TRAINING_MODULE_IDS, type TrainingModuleId } from '../contracts/scan-practice.ts';
import { LIVECODE_PERSONA_IDS } from './livecode-cases.ts';
import { SETUP_SIGNALS, type SetupSignal } from './module-types.ts';
import { MODULE_GROUP, MODULES } from './modules.ts';
import { PRESET_BY_ID, TRAINING_PRESETS } from './presets.ts';
import {
  effectiveModuleIds,
  type ModuleSetup,
  recommendedRoles,
  resolveModules,
  type TrainingFacts,
  withModule,
} from './resolve.ts';
import { ALL_STEPS, MODULE_STEPS, ROUNDS, scannerRoundSteps } from './rounds.ts';
import { APPROVAL_MODE_STEPS, approvalRoundSteps } from './rounds-b.ts';

/** The formula the server shipped before the resolver (`effectiveModules`), kept here as the reference. */
function legacyEffective(setup: ModuleSetup, signals: ReadonlySet<SetupSignal>): string[] {
  const preset = PRESET_BY_ID[setup.preset];
  const auto = MODULES.filter(
    (m) =>
      m.autoOn.signals.some((s) => signals.has(s)) ||
      m.autoOn.setupPresets.some((p) => preset.follows.includes(p)),
  ).map((m) => m.id);
  const set = new Set<string>([...preset.modules, ...auto, ...setup.modulesOn]);
  for (const m of setup.modulesOff) set.delete(m);
  return [...set].sort();
}

/** A small seeded generator, so a failure is reproducible. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function randomCase(r: () => number) {
  const preset = TRAINING_PRESETS[Math.floor(r() * TRAINING_PRESETS.length)];
  if (!preset) throw new Error('no presets');
  const pick = <T>(list: readonly T[], p: number) => list.filter(() => r() < p);
  const signals = new Set<SetupSignal>(pick(SETUP_SIGNALS, 0.25));
  const modulesOn = pick(TRAINING_MODULE_IDS, 0.2);
  const modulesOff = pick(TRAINING_MODULE_IDS, 0.2).filter((m) => !modulesOn.includes(m));
  return { setup: { preset: preset.id, modulesOn, modulesOff } satisfies ModuleSetup, signals };
}

const facts = (
  signals: Iterable<SetupSignal>,
  more: Partial<TrainingFacts> = {},
): TrainingFacts => ({
  signals: new Set(signals),
  ...more,
});

describe('resolveModules', () => {
  it('equals the server formula for random setups and signals (no gates)', () => {
    const r = rng(26);
    for (let i = 0; i < 500; i++) {
      const { setup, signals } = randomCase(r);
      const client = effectiveModuleIds(setup, facts(signals)).sort();
      expect(client, JSON.stringify({ setup, signals: [...signals] })).toEqual(
        legacyEffective(setup, signals),
      );
    }
  });

  it('lists every module once, in module order', () => {
    const states = resolveModules({ preset: 'gym', modulesOn: [], modulesOff: [] }, facts([]));
    expect(states.map((s) => s.id)).toEqual(MODULES.map((m) => m.id));
  });

  it('turns a module on by its signal, with the signal as the reason', () => {
    const setup: ModuleSetup = { preset: 'custom', modulesOn: [], modulesOff: [] };
    const state = resolveModules(
      setup,
      facts(['livecode_in_use'], { counts: { livecode_in_use: 3 } }),
    ).find((s) => s.id === 'livecode');
    expect(state).toMatchObject({
      on: true,
      recommended: true,
      reasons: [{ signal: 'livecode_in_use', count: 3 }],
      gate: null,
    });
  });

  it('keeps a recommended module off when switched off by hand, and still marks it', () => {
    const setup: ModuleSetup = { preset: 'custom', modulesOn: [], modulesOff: ['marquee'] };
    const state = resolveModules(setup, facts(['marquee_paired'])).find((s) => s.id === 'marquee');
    expect(state).toMatchObject({ on: false, recommended: true });
  });

  it('gates by plan, then by setup, and an off gate beats a hand switch', () => {
    const setup: ModuleSetup = {
      preset: 'custom',
      modulesOn: ['livecode', 'groups'],
      modulesOff: [],
    };
    const states = resolveModules(
      setup,
      facts([], { planOff: new Set(['passes.rolling']), unsupported: new Set(['groups']) }),
    );
    const by = (id: TrainingModuleId) => states.find((s) => s.id === id);
    expect(by('livecode')).toMatchObject({
      on: false,
      gate: { kind: 'plan', key: 'passes.rolling' },
    });
    expect(by('groups')).toMatchObject({ on: false, gate: { kind: 'setup' } });
  });

  it('does not list a module the platform has off', () => {
    const setup: ModuleSetup = { preset: 'custom', modulesOn: [], modulesOff: [] };
    const ids = resolveModules(setup, facts([], { hidden: new Set(['marquee']) })).map((s) => s.id);
    expect(ids).not.toContain('marquee');
  });

  it('recommends roles from their signals and no module', () => {
    expect(recommendedRoles(new Set(['lobby_paired', 'managers_set']))).toEqual([
      'kiosk',
      'manager',
    ]);
    expect(recommendedRoles(new Set(['operator_paired']))).toEqual(['desk']);
    const states = resolveModules(
      { preset: 'custom', modulesOn: [], modulesOff: [] },
      facts(['lobby_paired', 'operator_paired']),
    );
    expect(
      states.every((s) =>
        s.reasons.every((h) => !['lobby_paired', 'operator_paired'].includes(h.signal)),
      ),
    ).toBe(true);
  });
});

describe('withModule', () => {
  it('writes a sparse override: the resulting on state is the one asked for', () => {
    const r = rng(7);
    for (let i = 0; i < 300; i++) {
      const { setup, signals } = randomCase(r);
      const f = facts(signals);
      const id = TRAINING_MODULE_IDS[
        Math.floor(r() * TRAINING_MODULE_IDS.length)
      ] as TrainingModuleId;
      for (const want of [true, false]) {
        const next = withModule(setup, f, id, want);
        expect(resolveModules(next, f).find((s) => s.id === id)?.on).toBe(want);
        expect(next.modulesOn.filter((m) => next.modulesOff.includes(m))).toEqual([]);
      }
    }
  });

  it('turning on a default module removes it from modulesOff, adds nothing', () => {
    const setup: ModuleSetup = { preset: 'custom', modulesOn: [], modulesOff: ['marquee'] };
    const next = withModule(setup, facts(['marquee_paired']), 'marquee', true);
    expect(next).toEqual({ preset: 'custom', modulesOn: [], modulesOff: [] });
  });
});

describe('module ids and steps', () => {
  it('groups every module', () => {
    for (const id of TRAINING_MODULE_IDS) expect(MODULE_GROUP[id], id).toBeDefined();
  });

  it('gives the two new modules a round step each, and the approval modes theirs', () => {
    expect(MODULE_STEPS.livecode?.id).toBe('scanner.m_livecode');
    expect(MODULE_STEPS.marquee?.id).toBe('scanner.m_marquee');
    expect(ALL_STEPS.map((s) => s.id)).toEqual(
      expect.arrayContaining(['approval.badge', 'approval.remote']),
    );
    expect(approvalRoundSteps('pin')).toBe(ROUNDS.approval);
    expect(approvalRoundSteps('badge').map((s) => s.id)).toContain('approval.badge');
    expect(approvalRoundSteps('badge').map((s) => s.id)).not.toContain('approval.pin');
    expect(approvalRoundSteps('remote')).toHaveLength(ROUNDS.approval.length);
    expect(APPROVAL_MODE_STEPS.badge.passes).toContain('drew');
  });
});

describe('SK24 practice regression', () => {
  it('keeps the LiveCode personas and the read step they had, now under livecode', () => {
    const step = MODULE_STEPS.livecode;
    expect(step?.passes).toEqual([...LIVECODE_PERSONA_IDS]);
    expect(step).toMatchObject({ kind: 'read', exit: 'next', icon: 'screenshot' });
    expect(MODULE_STEPS.screenshots?.passes).toEqual([]);
    expect(MODULE_STEPS.screenshots).toMatchObject({ kind: 'read', exit: 'next' });
  });

  it('puts the livecode step in the scanner round when livecode is on, within the cap of 13', () => {
    const ids = scannerRoundSteps(['screenshots', 'livecode']).map((s) => s.id);
    expect(ids).toContain('scanner.m_livecode');
    expect(scannerRoundSteps([...TRAINING_MODULE_IDS])).toHaveLength(13);
  });
});
