import type { ScanBecause } from '../contracts/scan-settings-because.ts';
import type { ScanSetupPreset } from '../contracts/scan-setup-intent.ts';

/** The menu item and the step-up prompt for minting a pairing code. */
export const ADD_SCANNER_LABEL = 'Add scanner';

/** Setup preset names by stored id: gallery tiles, the wizard and the device sheet. Ids never change. */
export const SCAN_SETUP_PRESET_LABELS: Readonly<Record<ScanSetupPreset, string>> = {
  front_desk: 'Front desk',
  event_night: 'Event night',
  venue: 'Several areas',
  club: 'Club entry',
  conference: 'Conference',
  gates: 'Ticket gates',
  counter: 'Counter',
  pickup: 'Pickup',
  capacity: 'Capacity',
};

/** A label for any stored id; an id this build does not know reads as a neutral name. */
export const scanSetupPresetLabel = (id: string): string =>
  (SCAN_SETUP_PRESET_LABELS as Readonly<Record<string, string>>)[id] ?? 'Preset';

/** Setup checks and plan errors, shared by the server, the wizard and the session page. `{x}` marks a value. */
export const SCAN_SETUP_COPY = {
  checks: {
    noExit: 'No one can scan out of {place}. Set a device to In and out.',
    noManager: 'When {place} is full, only a Manager can let people in. Add a Manager.',
    noStaff: '{door} needs staff to sign in. Add a person.',
    planMissesPlace: "{template} has no plan for {place}. Add {place} to a plan or it's refused.",
    hoursDiffer: '{template} ({plan}) and {door} are never open at the same time on {day}.',
    eventNoPasses: '{event} has no passes yet. Issue passes before the doors open.',
    readerBoth: "A barcode reader can't tell in from out. Set {device} to In.",
    placeOnEvent: "{door} admits only events, so it can't check a zone. Remove the zone.",
    directionNeedsTracking:
      "{door} has a direction, but its check-in type doesn't track in and out. Set it to Track in / out.",
    offlineListBlocked: "{door} can't use the offline list. {reason}",
    acceptedCodesEmpty: '{door} accepts no code that every level allows. Widen one.',
    testOnly:
      'Test mode: these doors admit test passes only. Places and staff are shared with live.',
  },
  fixes: {
    device_direction: 'Set {device} to {direction}',
    add_device: 'Add an exit device',
    add_staff: 'Add a Manager',
    remove_place: 'Remove the zone',
    track_in_out: 'Track in / out',
    open_template: 'Edit {template}',
  },
  issues: {
    SETUP_REF_UNKNOWN: 'Nothing in this setup is called {ref}. Check the name.',
    SETUP_REF_DUPLICATE: '{ref} is used twice. Give each place and event its own ref.',
    SETUP_REF_KIND: '{ref} is not a {kind}. Name a {kind} here.',
    ZONE_NOT_FOUND: 'Zone not found. Pick another zone.',
    ZONE_ARCHIVED: 'This zone is archived. Restore it or pick another.',
    ZONE_CYCLE: "A zone can't sit inside itself. Change where {ref} sits.",
    ZONE_DEPTH: 'Zones nest three levels deep at most. Move {ref} up a level.',
    ZONE_KEY_TAKEN: 'Another zone uses the key {key}. Choose another key.',
    EVENT_NOT_FOUND: 'Event not found. Pick another event.',
    TEMPLATE_NOT_FOUND: 'Pass type not found. Pick another pass type.',
    SETUP_ADMITS_EMPTY: 'Choose a pass type or an event for {door}.',
    SETUP_TOO_MANY_EVENTS: '{door} admits more than 10 events. Remove some.',
    SETUP_TOO_MANY_NEW_EVENTS: 'This setup makes more than 10 events. Remove some.',
    SETUP_TOO_MANY_TEMPLATES: '{door} admits more than 100 pass types. Remove some.',
    SETUP_HARD_LIMIT_NO_CAPACITY:
      '{door} has a hard limit but its place has no max. Set a max inside.',
    SETUP_HOURS_EMPTY: 'Add opening hours for {door}, or set it to always open.',
    SETUP_CLOSES_BEFORE_OPENS: '{event} closes before it opens. Change the times.',
  },
} as const;
export type ScanSetupCheckKey = keyof typeof SCAN_SETUP_COPY.checks;
export type ScanSetupIssueCode = keyof typeof SCAN_SETUP_COPY.issues;

/** Go live refused: a template's custom scan screen is not in the Live plan. */
export const SCAN_GO_LIVE_CUSTOM_SCREEN =
  "Your plan doesn't include custom scan screens: remove the screen from {name}, or change plan.";

/** Scanner detail: the saved settings failed to load and defaults are shown. */
export const SCAN_SETTINGS_INVALID =
  "This scanner's saved settings could not be read, so defaults are in use. Change and save any setting to replace them.";

/** A Staff-audience monitor's note. */
export const SCAN_MONITOR_STAFF_NOTE = 'Anyone who can see the screen sees names.';

/** A Staff-audience monitor with no network lock. */
export const SCAN_MONITOR_NO_LOCK_NOTE = 'Names show as initials until a network lock is set.';

/** Why a setting reads Auto or is held, by `because` code: the settings view's readout. */
export const SCAN_BECAUSE_COPY: Readonly<Record<ScanBecause, string>> = {
  baseline: 'Default.',
  'device.reported': 'This device has it.',
  'device.missing': 'Not on this device.',
  'device.unknown': "This device hasn't reported yet.",
  'display.reported': 'Matches the screens this device reported.',
  'plan.included': 'Included in your plan.',
  'plan.missing': 'Not in your plan.',
  'mode.test': 'On in Test mode.',
  'type.staff': 'On for staff devices.',
  'type.guest': 'Off on guest screens.',
  'staff.pins': 'This door has staff with PINs.',
  'staff.none': 'No staff have a PIN yet.',
  'staff.bound_manager': 'This device belongs to a manager.',
  'org.forced': 'Your org requires it.',
  'level.stricter': 'A stricter setting holds it.',
  'help.managers': 'Managers on duty respond.',
  'help.admins': 'No managers, so admins respond.',
  'approvals.managers': 'Managers approve.',
  'approvals.admins': 'No managers, so admins approve.',
  'accepted.none': 'No value is allowed at every level. Widen one.',
  'session.recipe': "From the door's starting point.",
  'template.codes': "Limited to the pass type's codes.",
  'admits.templates': 'Admits the pass types you chose.',
  'admits.event': "Admits the event's passes.",
  'hours.always': 'No hours set, so always open.',
  'hours.org': "Follows your org's hours.",
  'hours.event': "Follows the event's window.",
  'areas.none': 'No capacity set for this door.',
  'areas.capacity': 'This door has a capacity.',
  'type.proposed_scanner': 'A camera on a small screen: Scanner.',
  'type.proposed_operator': 'A large screen or no camera: Operator.',
  'type.proposed_guest': 'Joined with a guest code.',
};
