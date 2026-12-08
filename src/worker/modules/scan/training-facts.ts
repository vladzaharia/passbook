import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import { TRAINING_ROLE_IDS } from '../../../shared/contracts/scan-practice-ids.ts';
import type {
  ModuleStateView,
  RoleStateView,
  TrainingFacts,
} from '../../../shared/contracts/scan-training-setup.ts';
import { ROLE_SIGNALS, type SetupSignal } from '../../../shared/staff-training/module-types.ts';
import {
  type ModuleSetup,
  type TrainingFacts as ResolverFacts,
  resolveModules,
} from '../../../shared/staff-training/resolve.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { dataFacts } from '../prints/repo-staff-kit-signals.ts';
import { acceptedForms } from '../prints/staff-kit-forms.ts';
import { type OrgFacts, orgFacts, withOrgSignals } from '../prints/staff-kit-org-facts.ts';
import { acceptedTemplates } from '../prints/staff-kit-session.ts';
import { setupSignals } from '../prints/staff-kit-signals.ts';
import { storedAdmits } from './admits.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';

export interface LoadedFacts {
  signals: Set<SetupSignal>;
  counts: Partial<Record<SetupSignal, number>>;
  org: OrgFacts;
}

/** What the session and its org can support: the signals that hold, their counts, and the plan and platform gates. */
export async function loadFacts(
  ctx: ServiceContext,
  row: ScanningSessionRow,
): Promise<LoadedFacts> {
  const settings = ScannerSettingsSchema.safeParse(JSON.parse(row.settings));
  const admits = storedAdmits(row.accepts);
  if (!settings.success || admits === undefined)
    throw new ValidationError('The session settings cannot be read.');
  const accepted = await acceptedTemplates(ctx, row, settings.data, admits);
  const [fromData, forms, org] = await Promise.all([
    dataFacts(ctx.env.DB, row.org_id, row.mode, row.id, accepted, ctx.clock.now()),
    acceptedForms(ctx, row.org_id, row.mode, accepted),
    orgFacts(ctx, row.org_id, row.mode),
  ]);
  const signals = withOrgSignals(
    new Set<SetupSignal>([
      ...setupSignals({
        settings: settings.data,
        hours: row.hours,
        eventIds: admits?.eventIds ?? [],
      }),
      ...fromData.signals,
      ...(forms.printDesign ? (['print_design_template'] as const) : []),
      ...(forms.pickup ? (['pickup_template'] as const) : []),
    ]),
    org,
    settings.data.checkIn?.acceptedCodes,
  );
  return { signals, counts: fromData.counts, org };
}

export function resolverFacts(f: LoadedFacts): ResolverFacts {
  return { signals: f.signals, counts: f.counts, ...f.org.gates };
}

/** The wire form of the facts, for `?facts=1`. */
export function wireFacts(f: LoadedFacts): TrainingFacts {
  return {
    signals: [...f.signals],
    lobby: f.signals.has('lobby_paired'),
    counts: Object.fromEntries(Object.entries(f.counts)),
    phoneTap: f.org.phoneTap,
  };
}

export async function trainingFacts(
  ctx: ServiceContext,
  row: ScanningSessionRow,
): Promise<TrainingFacts> {
  return wireFacts(await loadFacts(ctx, row));
}

/** Every visible guide module with its state (SK26 §2.3 and §2.4). */
export function moduleStates(
  setup: ModuleSetup & { roles?: readonly string[] },
  f: LoadedFacts,
): ModuleStateView[] {
  return resolveModules(setup, resolverFacts(f)).map((m) => ({
    id: m.id,
    on: m.on,
    recommended: m.recommended,
    reasons: m.reasons.map((r) => (r.count === undefined ? { signal: r.signal } : r)),
    gate: m.gate,
  }));
}

/** Every role: on in the saved setup, recommended by a paired device or a manager, and plan-gated where the plan lacks it. */
export function roleStates(roles: readonly string[], f: LoadedFacts): RoleStateView[] {
  return TRAINING_ROLE_IDS.map((id) => {
    const signal = (ROLE_SIGNALS as Partial<Record<string, SetupSignal>>)[id];
    return {
      id,
      on: roles.includes(id),
      recommended: signal !== undefined && f.signals.has(signal),
      gate: f.org.roleGates[id] ? { kind: 'plan', ...f.org.roleGates[id] } : null,
    };
  });
}
