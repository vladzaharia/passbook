import { doorRows } from './staff-kit-copy.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';

const SETTINGS = {
  letInAgain: 'manager',
  offline: true,
  whenOffline: 'decide',
  showPhoto: true,
  hardLimit: true,
  approvals: 'desk',
} as const;

/** A Door guide input for tests: `load` 'max' fills every list to its cap. */
export function doorInput(
  load: 'typical' | 'max' = 'typical',
  size: 'standard' | 'large' = 'standard',
): DoorInput {
  const max = load === 'max';
  return {
    meta: {
      orgName: 'Northwind Fitness',
      accent: '#0f766e',
      mark: 'full',
      sessionName: 'Front door',
      printed: 'Dec 4, 2026, 3:15 PM',
      today: 'Friday, December 4',
      hoursToday: '6 am to 10 pm',
      edition: '7KQ4',
      size,
      cover: 'panel',
      eyebrow: 'Door guide',
    },
    templates: [
      'Member',
      'Day pass',
      'Guest',
      'Trial',
      'Staff',
      'Class pack',
      'Annual',
      'Family',
    ].slice(0, max ? 8 : 3),
    anyPass: false,
    doorRows: doorRows(SETTINGS, 15),
    approvers: Array.from({ length: max ? 6 : 2 }, (_, i) => ({
      name: `Manager ${String.fromCharCode(65 + i)}`,
      role: i < 4 ? ('manager' as const) : ('desk' as const),
    })),
    modules: max
      ? [
          'ins_outs',
          'wrong_door',
          'groups',
          'photo_name',
          'screenshots',
          'offline',
          'printed',
          'capacity',
          'approval',
          'visitors',
          'tags',
          'badges',
        ]
      : [],
    setup: {
      roles: ['scanner', 'desk', 'kiosk'],
      houseRules: max
        ? [
            'Match the face to the photo on every green.',
            'Never say a PIN. Never ask for one.',
            'A mistake? Undo it, on your device.',
            'Staff badge on, always.',
            'Bags to the desk.',
            'Doors close at ten.',
          ]
        : ['Match the face to the photo on every green.'],
      contacts: max
        ? [
            'Front desk 555-0100',
            'Security 555-0101',
            'Owner 555-0102',
            'Facilities 555-0103',
            'IT 555-0104',
            'Nurse 555-0105',
          ]
        : ['Front desk 555-0100'],
    },
  };
}
