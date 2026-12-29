import type {
  ScanSetupPreset,
  SetupDevice,
  SetupDoor,
  SetupHours,
} from './contracts/scan-setup-intent.ts';
import { SCAN_SETUP_PRESET_LABELS } from './copy/scan-setup.ts';

// A history location belongs to one explicit session. Presets must never copy it to another.
type More = Omit<NonNullable<SetupDoor['more']>, 'profileHistoryZoneId'>;
type Scanners = NonNullable<SetupDoor['scanners']>;

/**
 * One preset, two readers. The wizard starts its answers from `names`, `where`, `count`, `scanners`,
 * `devices` and `hours`; the door it sends then carries them all. `applyPreset` fills the same fields
 * (and `more`) only for a door that leaves them out, which is how the API takes a preset. A preset
 * with `fills: false` adds nothing there (event_night decides itself; venue adds nothing).
 */
export interface PresetSpec {
  label: string;
  /** The wizard's name chips; the first is the start. */
  names: readonly [string, ...string[]];
  /** Where asks for: nothing, one counted area (`count` names it and starts it on) or an area tree. */
  where: 'none' | 'count' | 'areas';
  count?: string;
  scanners: Scanners;
  devices: SetupDevice[];
  more: More;
  hours?: SetupHours;
  /** Keeps the line moving offline, for a door that needs no exits. */
  offlineList?: boolean;
  /** False: the answers start the wizard, and `applyPreset` adds nothing or decides itself. */
  fills: boolean;
}

function deepFreeze<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const child of Object.values(v)) deepFreeze(child);
  }
  return v;
}

const SPECS: Record<ScanSetupPreset, PresetSpec> = {
  front_desk: {
    label: SCAN_SETUP_PRESET_LABELS.front_desk,
    names: ['Front desk', 'Main door', 'Reception'],
    where: 'count',
    scanners: { by: 'staff' },
    devices: [{ layout: 'operator' }, { layout: 'phone' }],
    more: { lookup: true, showPhoto: true },
    fills: true,
  },
  event_night: {
    label: SCAN_SETUP_PRESET_LABELS.event_night,
    names: ['Doors', 'Main entrance', 'Gate'],
    where: 'none',
    scanners: { by: 'anyone', as: 'door' },
    devices: [{ layout: 'phone' }],
    more: {},
    offlineList: true,
    fills: false,
  },
  venue: {
    label: SCAN_SETUP_PRESET_LABELS.venue,
    names: ['Main door', 'Pool gate', 'Side entrance'],
    where: 'areas',
    scanners: { by: 'anyone', as: 'door' },
    devices: [{ layout: 'phone' }],
    more: {},
    fills: false,
  },
  club: {
    label: SCAN_SETUP_PRESET_LABELS.club,
    names: ['Entrance', 'Main door', 'Turnstile'],
    where: 'count',
    count: 'Inside',
    scanners: { by: 'anyone', as: 'door' },
    devices: [
      { layout: 'phone', direction: 'in' },
      { layout: 'phone', direction: 'out' },
    ],
    more: { checkIn: { mode: 'in_out' } },
    fills: true,
  },
  conference: {
    label: SCAN_SETUP_PRESET_LABELS.conference,
    names: ['Badge desk', 'Registration', 'Main entrance'],
    where: 'none',
    scanners: { by: 'staff' },
    devices: [{ layout: 'operator' }, { layout: 'phone' }],
    more: { checkIn: { mode: 'daily' }, lookup: true, showPhoto: true },
    hours: { every: ['08:00-18:00'] },
    fills: true,
  },
  gates: {
    label: SCAN_SETUP_PRESET_LABELS.gates,
    names: ['Gate A', 'Main gate', 'Entrance'],
    where: 'none',
    scanners: { by: 'anyone', as: 'door' },
    devices: [{ layout: 'phone' }, { layout: 'phone' }, { layout: 'phone', reader: 'barcode' }],
    more: { checkIn: { mode: 'single' } },
    offlineList: true,
    fills: true,
  },
  counter: {
    label: SCAN_SETUP_PRESET_LABELS.counter,
    names: ['Counter', 'Till', 'Cafe'],
    where: 'none',
    scanners: { by: 'staff' },
    devices: [{ layout: 'operator' }, { layout: 'customer' }],
    more: {
      checkIn: { mode: 'unlimited' },
      flow: 'choose',
      lookup: true,
      customer: { greet: true, showReady: true },
    },
    fills: true,
  },
  pickup: {
    label: SCAN_SETUP_PRESET_LABELS.pickup,
    names: ['Pickup', 'Collection', 'Will call'],
    where: 'none',
    scanners: { by: 'staff' },
    devices: [{ layout: 'operator' }],
    more: { checkIn: { mode: 'single' }, lookup: true },
    fills: true,
  },
  capacity: {
    label: SCAN_SETUP_PRESET_LABELS.capacity,
    names: ['Entrance', 'Ticket check', 'Main door'],
    where: 'count',
    count: 'Galleries',
    scanners: { by: 'anyone', as: 'door' },
    devices: [
      { layout: 'phone', direction: 'in' },
      { layout: 'phone', direction: 'out' },
    ],
    more: { checkIn: { mode: 'in_out' }, hardLimit: true },
    hours: { every: ['09:00-17:00'] },
    fills: true,
  },
};

/** Read-only: a door must never share an array or object with a spec. */
export const PRESET_SPECS: Readonly<Record<ScanSetupPreset, PresetSpec>> = deepFreeze(SPECS);

/** Fills what the door leaves out; the door's own `more` wins setting by setting. */
export function fillDoor(spec: PresetSpec, door: SetupDoor): SetupDoor {
  return {
    ...door,
    scanners: door.scanners ?? structuredClone(spec.scanners),
    devices: door.devices ?? structuredClone(spec.devices),
    ...(door.hours === undefined && spec.hours ? { hours: structuredClone(spec.hours) } : {}),
    more: { ...structuredClone(spec.more), ...door.more },
  };
}
