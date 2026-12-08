// Seeds for a session's saved Print staff kit setup. Same contract as example-seeds.ts.
const SETUP = {
  roles: ['scanner', 'desk'],
  preset: 'gym',
  modulesOn: ['ins_outs', 'offline'],
  modulesOff: ['capacity'],
  houseRules: ['Wristbands on every guest', 'Kids under 12 climb with an adult'],
  contacts: ['Front desk: ext 21', 'Manager on duty: ext 40'],
  replacedRows: { scanner: ['no_phone'], desk: ['no_phone'] },
  requirePractice: 'offer',
};

const CONTROLS = {
  pieces: ['door_guide', 'pocket_cards'],
  stations: { door: 2, desk: 1 },
  cards: { scanner: 6, desk: 2 },
  paper: 'letter',
  cardStock: 'badge_insert',
  cover: 'panel',
  size: 'standard',
  motif: 'template_art',
};

const MODULES = [
  {
    id: 'ins_outs',
    on: true,
    recommended: true,
    reasons: [{ signal: 'several_doors' }],
    gate: null,
  },
  {
    id: 'capacity',
    on: false,
    recommended: false,
    reasons: [],
    gate: { kind: 'plan', key: 'scanning.rules:capacity', plan: 'Backstage' },
  },
];

const ROLES = [
  { id: 'scanner', on: true, recommended: true, gate: null },
  { id: 'desk', on: true, recommended: false, gate: null },
];

const RECORD = {
  ...SETUP,
  updatedAt: 1795399200000,
  updatedBy: '0193a1b2-7c00-7000-8000-000000000011',
  printedEdition: 'k7q2m9x4',
};

export const TRAINING_SEEDS: Record<string, unknown> = {
  'scanners.getScanningSessionsByIdTrainingSetup response': {
    setup: RECORD,
    controls: CONTROLS,
    currentEdition: 'k7q2m9x4',
    modules: MODULES,
    roles: ROLES,
  },
  'scanners.putScanningSessionsByIdTrainingSetup request': {
    setup: SETUP,
    controls: CONTROLS,
    printed: true,
  },
  'scanners.putScanningSessionsByIdTrainingSetup response': {
    setup: RECORD,
    controls: CONTROLS,
    currentEdition: 'k7q2m9x4',
    modules: MODULES,
    roles: ROLES,
  },
};
