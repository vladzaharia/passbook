import type {
  TrainingModuleId,
  TrainingPresetId,
  TrainingRole,
} from '../contracts/scan-practice.ts';
import {
  MODULE_PLAN_KEY,
  ROLE_SIGNALS,
  type SetupSignal,
  type TrainingModuleDef,
} from './module-types.ts';
import { MODULES } from './modules.ts';
import { PRESET_BY_ID } from './presets.ts';

/** Why a module cannot be on: the plan lacks it, or this session cannot support it. A module the platform has off is not listed. */
export type ModuleGate = 'plan' | 'setup';

/** A signal that holds, with its count where the signal is a count. */
export interface SignalHit {
  signal: SetupSignal;
  count?: number;
}

export interface ModuleState {
  id: TrainingModuleId;
  /** In effect: no gate, and the default or a hand switch says on. */
  on: boolean;
  /** On by default because a signal holds or the preset follows a setup preset; a hand switch does not change it. */
  recommended: boolean;
  /** The signals that hold for this module, in the module's order. */
  reasons: readonly SignalHit[];
  gate: {
    kind: ModuleGate;
    /** The entitlement key, for a plan gate. */
    key?: string;
    /** The plan that includes it, when known. */
    plan?: string;
  } | null;
}

/** What the org and the session say, as data. The server fills it from D1; the Console fills it from the same API. */
export interface TrainingFacts {
  signals: ReadonlySet<SetupSignal>;
  counts?: Partial<Record<SetupSignal, number>>;
  /** Setup presets the session follows, for `autoOn.setupPresets`. */
  setupPresets?: readonly string[];
  /** Entitlement keys the org lacks; a module with one of them in `MODULE_PLAN_KEY` is plan-gated. */
  planOff?: ReadonlySet<string>;
  /** The plan that includes an entitlement key, for the gate's words. */
  planFor?: Readonly<Record<string, string>>;
  /** Modules this session cannot support (no Groups, no offline mode, no template). Gate `setup`. */
  unsupported?: ReadonlySet<TrainingModuleId>;
  /** Modules the platform has off. Not listed. */
  hidden?: ReadonlySet<TrainingModuleId>;
}

/** The part of a training setup the resolver reads. */
export interface ModuleSetup {
  preset: TrainingPresetId;
  modulesOn: readonly TrainingModuleId[];
  modulesOff: readonly TrainingModuleId[];
}

function hits(m: TrainingModuleDef, f: TrainingFacts): SignalHit[] {
  return m.autoOn.signals
    .filter((s) => f.signals.has(s))
    .map((signal) => {
      const count = f.counts?.[signal];
      return count === undefined ? { signal } : { signal, count };
    });
}

function gateOf(id: TrainingModuleId, f: TrainingFacts): ModuleState['gate'] {
  const key = (MODULE_PLAN_KEY as Partial<Record<TrainingModuleId, string>>)[id];
  if (key !== undefined && f.planOff?.has(key)) {
    const plan = f.planFor?.[key];
    return plan === undefined ? { kind: 'plan', key } : { kind: 'plan', key, plan };
  }
  if (f.unsupported?.has(id)) return { kind: 'setup' };
  return null;
}

/** One state per visible module, in module order. The server's effective set is the `on` ones. */
export function resolveModules(setup: ModuleSetup, facts: TrainingFacts): ModuleState[] {
  const preset = PRESET_BY_ID[setup.preset];
  return MODULES.filter((m) => !facts.hidden?.has(m.id)).map((m) => {
    const gate = gateOf(m.id, facts);
    // A plan-locked module is never recommended and shows no reason.
    const reasons = gate?.kind === 'plan' ? [] : hits(m, facts);
    const follows = m.autoOn.setupPresets.some(
      (p) => preset.follows.includes(p) || facts.setupPresets?.includes(p),
    );
    const recommended = gate?.kind !== 'plan' && (reasons.length > 0 || follows);
    const isDefault = preset.modules.includes(m.id) || recommended;
    const on =
      gate === null &&
      (setup.modulesOn.includes(m.id) || (isDefault && !setup.modulesOff.includes(m.id)));
    return { id: m.id, on, recommended, reasons, gate };
  });
}

/**
 * The ids switched on, in the server's order: preset modules in preset order, then the
 * recommended ones in module order, then the ones switched on by hand. The Scanner round keeps
 * the first few module steps, so order decides what is practised and printed.
 */
export function effectiveModuleIds(setup: ModuleSetup, facts: TrainingFacts): TrainingModuleId[] {
  const states = resolveModules(setup, facts);
  const on = new Set(states.filter((s) => s.on).map((s) => s.id));
  const order = [
    ...PRESET_BY_ID[setup.preset].modules,
    ...states.filter((s) => s.recommended).map((s) => s.id),
    ...setup.modulesOn,
  ];
  return [...new Set(order)].filter((id) => on.has(id));
}

/** Roles a signal recommends. A role is not a module; it has no switch. */
export function recommendedRoles(signals: ReadonlySet<SetupSignal>): TrainingRole[] {
  return (Object.entries(ROLE_SIGNALS) as [TrainingRole, SetupSignal][])
    .filter(([, s]) => signals.has(s))
    .map(([role]) => role);
}

/** Switch a module on or off as a sparse override of its default: the default moves with the org, an override stays. */
export function withModule(
  setup: ModuleSetup,
  facts: TrainingFacts,
  id: TrainingModuleId,
  on: boolean,
): ModuleSetup {
  const state = resolveModules(setup, facts).find((s) => s.id === id);
  // A gated or hidden module has no switch: nothing is written.
  if (!state || state.gate !== null) return setup;
  const preset = PRESET_BY_ID[setup.preset];
  const isDefault = state.recommended || preset.modules.includes(id);
  const without = (list: readonly TrainingModuleId[]) => list.filter((m) => m !== id);
  if (on) {
    return {
      ...setup,
      modulesOff: without(setup.modulesOff),
      modulesOn: isDefault ? without(setup.modulesOn) : [...without(setup.modulesOn), id],
    };
  }
  return {
    ...setup,
    modulesOn: without(setup.modulesOn),
    modulesOff: isDefault ? [...without(setup.modulesOff), id] : without(setup.modulesOff),
  };
}
