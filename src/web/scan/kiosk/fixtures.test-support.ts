import { defaultNfcReaderSettings } from '../../../shared/contracts/nfc-reader.ts';
import type { KioskConfig, KioskView } from '../../../shared/contracts/scan-kiosk.ts';
import { initialState } from './reduce.ts';
import { reduce } from './reduce-flow.ts';
import type { KioskEffect, KioskEvent, KioskState } from './types.ts';

export const CONFIG: KioskConfig = {
  name: 'Kiosk 1',
  mode: 'live',
  timeZone: 'America/Los_Angeles',
  configEpoch: 1,
  entries: { pass: true, findMe: true, code: true, walkIn: true, leaving: true },
  findMeKinds: ['name_phone', 'email'],
  direction: 'in',
  hours: null,
  staffedHours: null,
  idle: { warnS: 20, resetS: 30 },
  help: { unstaffedText: 'Please see the desk.' },
  walkIn: null,
  hostPicker: true,
  helpConnected: true,
  nfcReader: defaultNfcReaderSettings('kiosk'),
  readerEpoch: 0,
};

export const TERMS = {
  agreementId: 'ag-terms',
  versionId: 'v-terms',
  kind: 'agreement',
  title: 'Visitor terms',
  body: 'Keep to the marked paths.\nWear your badge.',
  minors: 'none',
} as const;
export const WAIVER = {
  agreementId: 'ag-waiver',
  versionId: 'v-waiver',
  kind: 'waiver',
  title: 'Liability waiver',
  body: 'I accept the risks of the visit.',
  minors: 'guardian',
} as const;

/** A kiosk that offers New here: phone and company, a visiting host, one agreement and one waiver. */
export const WALKIN_CONFIG: KioskConfig = {
  ...CONFIG,
  walkIn: {
    fields: [
      { key: 'firstName', required: true },
      { key: 'lastName', required: true },
      { key: 'email', required: true },
      { key: 'phone', required: false },
      { key: 'visiting', required: false },
      { key: 'news', required: false },
    ],
    handoff: 'qr',
    agreements: [TERMS, WAIVER],
  },
};

export const T0 = 1_000_000;

export const fresh = (config: KioskConfig = CONFIG): KioskState => initialState(config, T0);

type Distribute<E> = E extends unknown ? Omit<E, 'now'> : never;

/** Runs events through the reducer at `now`, returning the final state and every effect. */
export function run(
  state: KioskState,
  events: Array<[number, Distribute<KioskEvent>]>,
): { state: KioskState; effects: KioskEffect[] } {
  const effects: KioskEffect[] = [];
  let s = state;
  for (const [now, e] of events) {
    const step = reduce(s, { ...e, now } as KioskEvent);
    s = step.state;
    effects.push(...step.effects);
  }
  return { state: s, effects };
}

export const welcome: KioskView = { screen: 'welcome', greet: 'Ada' };
export const seeDesk: KioskView = { screen: 'see_desk' };
