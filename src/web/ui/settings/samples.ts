import type { ReactNode } from 'react';
import type { ArrangementCardSpec } from './arrangement-gallery.tsx';
import type { PresetCardSpec } from './preset-gallery.tsx';
import type { SettingsView } from './types.ts';

// Fixtures for the kit's tests and story page. Nothing here is org data.
export const GROUP_TITLES: Readonly<Record<string, string>> = {
  modules: 'Modules',
  verdict: 'Verdict',
  words: 'Words',
  routes: 'Routes and lanes',
  timing: 'Timing',
  screen: 'Screen',
  camera: 'Camera',
  nfc: 'NFC',
};

export const CUSTOMER_VIEW: SettingsView = {
  kind: 'customer',
  level: 'device',
  revision: 7,
  presets: [
    {
      gallery: 'look',
      id: 'validator',
      source: 'preset',
      edited: true,
      auto: {
        resolved: 'validator',
        viewport: { width: 1920, height: 1080 },
        orientation: 'landscape',
      },
    },
  ],
  groups: [
    {
      key: 'modules',
      source: 'device',
      value: null,
      parentValue: null,
      parentSource: 'preset',
      levels: ['org', 'session', 'device'],
      presetable: true,
    },
    {
      key: 'verdict',
      source: 'preset',
      value: null,
      parentValue: null,
      parentSource: 'default',
      levels: ['org', 'session', 'device'],
      presetable: true,
    },
    {
      key: 'words',
      source: 'template',
      value: null,
      parentValue: null,
      parentSource: 'default',
      templateName: 'Gold member',
      levels: ['template'],
      presetable: true,
    },
    {
      key: 'routes',
      source: 'default',
      value: null,
      parentValue: null,
      parentSource: 'default',
      levels: ['device'],
      gate: { key: 'scanning.displayCustom', included: false, includedFrom: 'business' },
    },
    {
      key: 'timing',
      fields: [
        { key: 'idle', source: 'org', value: 45 },
        { key: 'hold', source: 'device', value: 8 },
      ],
      source: 'org',
      value: null,
      parentValue: null,
      parentSource: 'default',
      levels: ['org', 'session', 'device'],
      warning: { code: 'resolve_fallback', from: 'device' },
    },
    {
      key: 'screen',
      source: 'setup',
      value: null,
      parentValue: null,
      parentSource: 'default',
      levels: ['device'],
    },
    {
      key: 'camera',
      source: 'default',
      value: null,
      parentValue: null,
      parentSource: 'default',
      levels: ['device'],
      hidden: 'capability',
    },
    {
      key: 'nfc',
      source: 'default',
      value: null,
      parentValue: null,
      parentSource: 'default',
      levels: ['device'],
      hidden: 'capability',
    },
  ],
};

const REPLACES: PresetCardSpec['replaces'] = [
  { key: 'modules', label: 'Modules' },
  { key: 'verdict', label: 'Verdict' },
  { key: 'words', label: 'Words' },
  { key: 'accepted', label: 'Accepted codes', security: 'role_max' as const },
];

export const PRESET_NAMES = [
  ['auto', 'Automatic'],
  ['validator', 'Door'],
  ['split', 'Promo'],
  ['greeting', 'Welcome'],
  ['receipt', 'Payments'],
  ['frame', 'Signage'],
  ['line', 'Queue'],
  ['strip', 'Compact'],
  ['desk', 'Staff desk'],
] as const;

/** Verdict states every preset card can show, from copy in the real adapter. */
export const PRESET_OUTCOMES = [
  { value: 'ok', label: 'Ready' },
  { value: 'refused', label: 'Refused' },
] as const;

export const presetCards = (
  preview: (id: string, outcome: string) => ReactNode,
): PresetCardSpec[] =>
  PRESET_NAMES.map(([id, label]) => ({
    id,
    label,
    preview: (outcome) => preview(id, outcome),
    replaces: REPLACES,
  }));

export const ARRANGEMENTS: ArrangementCardSpec[] = [
  {
    id: 'auto',
    label: 'Automatic',
    displays: [{ slot: 'main', role: 'scanner', roleLabel: 'Auto' }],
  },
  {
    id: 'split',
    label: 'Scan and look up',
    displays: [
      { slot: 'main', role: 'operator', roleLabel: 'Look up' },
      { slot: 'cover', role: 'scanner', roleLabel: 'Scan' },
    ],
  },
  {
    id: 'operator-customer',
    label: 'Desk, guest on cover',
    displays: [
      { slot: 'main', role: 'operator', roleLabel: 'Operator' },
      { slot: 'cover', role: 'customer', roleLabel: 'Guest' },
    ],
  },
  {
    id: 'scanner-customer',
    label: 'Door, guest on cover',
    displays: [
      { slot: 'main', role: 'scanner', roleLabel: 'Scanner' },
      { slot: 'cover', role: 'customer', roleLabel: 'Guest' },
    ],
  },
  {
    id: 'inside',
    label: 'Inner screen only',
    displays: [
      { slot: 'main', role: 'scanner', roleLabel: 'Scanner' },
      { slot: 'cover', role: 'off', roleLabel: 'Off' },
    ],
  },
  {
    id: 'outside',
    label: 'Cover screen only',
    displays: [
      { slot: 'main', role: 'off', roleLabel: 'Off' },
      { slot: 'cover', role: 'customer', roleLabel: 'Guest' },
    ],
  },
  {
    id: 'main-external',
    label: 'Plug-in guest screen',
    displays: [
      { slot: 'main', role: 'scanner', roleLabel: 'Scanner' },
      { slot: 'external', role: 'customer', roleLabel: 'Guest' },
    ],
  },
  {
    id: 'operator-external',
    label: 'Desk with plug-in guest screen',
    displays: [
      { slot: 'main', role: 'operator', roleLabel: 'Operator' },
      { slot: 'cover', role: 'off', roleLabel: 'Off' },
      { slot: 'external', role: 'customer', roleLabel: 'Guest' },
    ],
  },
  {
    id: 'scanner-external',
    label: 'Door with plug-in guest screen',
    displays: [
      { slot: 'main', role: 'scanner', roleLabel: 'Scanner' },
      { slot: 'cover', role: 'off', roleLabel: 'Off' },
      { slot: 'external', role: 'customer', roleLabel: 'Guest' },
    ],
  },
];
