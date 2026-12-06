import {
  type KitCover,
  type KitPiece,
  type KitPrintRequest,
  type KitSize,
  type RequirePractice,
  TRAINING_LIMITS,
  type TrainingModuleId,
  type TrainingPresetId,
  type TrainingRole,
  type TrainingSetup,
} from '@/shared/contracts/scan-practice.ts';
import type { KitControls, TrainingSetupState } from '@/shared/contracts/scan-training-setup.ts';
import { TRAINING_PRESETS } from '@/shared/staff-training/presets.ts';

export const KIT_STEPS = [
  { id: 'pieces', title: 'Pieces', heading: 'What to print' },
  { id: 'use', title: 'Roles and use', heading: 'Roles and use' },
  { id: 'text', title: 'Text', heading: 'House rules and contacts' },
  { id: 'paper', title: 'Paper', heading: 'Paper and copies' },
  { id: 'review', title: 'Review', heading: 'Review' },
] as const;
export type KitStepId = (typeof KIT_STEPS)[number]['id'];

export type KitDraft = {
  pieces: KitPiece[];
  roles: TrainingRole[];
  preset: TrainingPresetId;
  modulesOn: TrainingModuleId[];
  modulesOff: TrainingModuleId[];
  /** One line per row. */
  houseRules: string;
  contacts: string;
  replacedScanner: string[];
  requirePractice: RequirePractice;
  paper: KitControls['paper'];
  cardStock: KitControls['cardStock'];
  cover: KitCover;
  size: KitSize;
  motif: KitControls['motif'];
  /** Copies per role: its Door guide station and its pocket card. */
  copies: Partial<Record<TrainingRole, number>>;
  greyscale: boolean;
};

export const presetOf = (id: TrainingPresetId) => TRAINING_PRESETS.find((p) => p.id === id);

export function emptyKitDraft(): KitDraft {
  const preset = presetOf('custom');
  return {
    pieces: ['door_guide'],
    roles: ['scanner'],
    preset: 'custom',
    modulesOn: [],
    modulesOff: [],
    houseRules: '',
    contacts: '',
    replacedScanner: [],
    requirePractice: 'offer',
    paper: 'letter',
    cardStock: 'badge_insert',
    cover: preset?.cover ?? 'panel',
    size: preset?.size ?? 'standard',
    motif: 'template_art',
    copies: { scanner: 1 },
    greyscale: false,
  };
}

const lines = (text: string) =>
  text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** The draft a saved setup and its controls describe; absent parts keep the defaults. */
export function draftFrom(
  state: TrainingSetupState | undefined,
  requirePractice: RequirePractice,
): KitDraft {
  const base = { ...emptyKitDraft(), requirePractice };
  const { setup, controls } = state ?? { setup: null, controls: null };
  const copies: KitDraft['copies'] = { ...base.copies };
  if (controls) {
    copies.scanner = controls.stations.door ?? controls.cards.scanner ?? 1;
    copies.desk = controls.stations.desk ?? controls.cards.desk;
    copies.kiosk = controls.stations.kiosk ?? controls.cards.kiosk;
    copies.manager = controls.cards.manager;
  }
  return {
    ...base,
    ...(controls
      ? {
          pieces: controls.pieces,
          paper: controls.paper,
          cardStock: controls.cardStock,
          cover: controls.cover,
          size: controls.size,
          motif: controls.motif,
          copies,
        }
      : {}),
    ...(setup
      ? {
          roles: setup.roles,
          preset: setup.preset,
          modulesOn: setup.modulesOn,
          modulesOff: setup.modulesOff,
          houseRules: setup.houseRules.join('\n'),
          contacts: setup.contacts.join('\n'),
          replacedScanner: setup.replacedRows.scanner ?? [],
        }
      : {}),
  };
}

/** Back to what the use type sets: modules, cover, size and replaced rows. */
export function resetToPreset(draft: KitDraft, preset: TrainingPresetId = draft.preset): KitDraft {
  const def = presetOf(preset);
  return {
    ...draft,
    preset,
    modulesOn: [],
    modulesOff: [],
    replacedScanner: [],
    cover: def?.cover ?? draft.cover,
    size: def?.size ?? draft.size,
  };
}

export const differsFromPreset = (d: KitDraft) => {
  const def = presetOf(d.preset);
  return (
    d.modulesOn.length > 0 ||
    d.modulesOff.length > 0 ||
    d.replacedScanner.length > 0 ||
    (def !== undefined && (def.cover !== d.cover || def.size !== d.size))
  );
};

export function moduleIsOn(d: KitDraft, id: TrainingModuleId): boolean {
  const inPreset = presetOf(d.preset)?.modules.includes(id) ?? false;
  return (inPreset && !d.modulesOff.includes(id)) || d.modulesOn.includes(id);
}

export function withModule(d: KitDraft, id: TrainingModuleId, on: boolean): KitDraft {
  const inPreset = presetOf(d.preset)?.modules.includes(id) ?? false;
  const without = (a: TrainingModuleId[]) => a.filter((m) => m !== id);
  const modulesOn = without(d.modulesOn);
  const modulesOff = without(d.modulesOff);
  if (on && !inPreset) modulesOn.push(id);
  if (!on && inPreset) modulesOff.push(id);
  return { ...d, modulesOn, modulesOff };
}

export function setupOf(d: KitDraft): TrainingSetup {
  return {
    roles: d.roles,
    preset: d.preset,
    modulesOn: d.modulesOn,
    modulesOff: d.modulesOff,
    houseRules: lines(d.houseRules),
    contacts: lines(d.contacts),
    replacedRows: d.replacedScanner.length
      ? { scanner: d.replacedScanner as NonNullable<TrainingSetup['replacedRows']['scanner']> }
      : {},
    requirePractice: d.requirePractice,
  };
}

const STATION: Partial<Record<TrainingRole, 'door' | 'desk' | 'kiosk'>> = {
  scanner: 'door',
  desk: 'desk',
  kiosk: 'kiosk',
};

export function controlsOf(d: KitDraft): KitControls {
  const stations: KitControls['stations'] = {};
  const cards: KitControls['cards'] = {};
  for (const role of d.roles) {
    const copies = d.copies[role] ?? 1;
    const station = STATION[role];
    if (station) stations[station] = copies;
    cards[role] = copies;
  }
  return {
    pieces: d.pieces,
    stations,
    cards,
    paper: d.paper,
    cardStock: d.cardStock,
    cover: d.cover,
    size: d.size,
    motif: d.motif,
  };
}

export const requestOf = (d: KitDraft): KitPrintRequest => ({
  ...controlsOf(d),
  setup: setupOf(d),
  ...(d.greyscale ? { greyscale: true } : {}),
});

const overLong = (text: string) =>
  text.split('\n').some((l) => l.length > TRAINING_LIMITS.textLineChars) ||
  lines(text).length > TRAINING_LIMITS.textLines;

/** Field errors by step. */
export function kitErrors(d: KitDraft): Partial<Record<KitStepId, Record<string, string>>> {
  const out: Partial<Record<KitStepId, Record<string, string>>> = {};
  if (d.pieces.length === 0) out.pieces = { pieces: 'Pick a piece.' };
  if (d.roles.length === 0) out.use = { roles: 'Pick a role.' };
  const text: Record<string, string> = {};
  const limit = `Up to ${TRAINING_LIMITS.textLines} lines of ${TRAINING_LIMITS.textLineChars} characters.`;
  if (overLong(d.houseRules)) text.houseRules = limit;
  if (overLong(d.contacts)) text.contacts = limit;
  if (Object.keys(text).length) out.text = text;
  return out;
}
