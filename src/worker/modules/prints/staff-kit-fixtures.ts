import { doorRows, withGreenlight } from './staff-kit-copy.ts';
import type { DoorInput } from './staff-kit-door-p1.ts';

const SETTINGS = {
  letInAgain: 'manager',
  offline: true,
  whenOffline: 'decide',
  showPhoto: true,
  hardLimit: true,
  approvals: 'desk',
} as const;

/** A string of at most `n` characters built from real words and ending on a whole word, so it wraps like a name or a sentence would. */
export function worst(seed: string, n: number): string {
  const full = `${seed} ${'Westbrook Harbourside Community '.repeat(Math.ceil(n / 32) + 1)}`;
  const cut = full.slice(0, n);
  return full[n] === ' ' ? cut : cut.slice(0, Math.max(cut.lastIndexOf(' '), 1)).trimEnd();
}

/** A Door guide input for tests: `load` 'max' fills every list to its cap with strings at each field's limit. */
export function doorInput(
  load: 'typical' | 'max' | 'all' | 'all-typical' = 'typical',
  size: 'standard' | 'large' = 'standard',
): DoorInput {
  /** 'all' is 'max' with every module and every code kind and Greenlight mode on; 'all-typical' is the same on typical text. */
  const all = load === 'all' || load === 'all-typical';
  const max = load === 'max' || load === 'all';
  return {
    meta: {
      orgName: max ? worst('Northwind', 44) : 'Northwind Fitness',
      accent: '#0f766e',
      mark: 'full',
      sessionName: 'Front door',
      printed: 'Dec 4, 2026, 3:15 PM',
      today: 'Friday, December 4',
      hoursToday: '6 am to 10 pm',
      edition: '7KQ4',
      size,
      cover: 'panel',
      motif: ['#0f766e', '#fde68a', '#1d3aba', '#111827', '#be185d', '#365314'].slice(
        0,
        max ? 6 : 2,
      ),
      eyebrow: 'Door guide',
    },
    templates: [
      { name: 'Member', bg: '#0f766e', fg: '#ffffff' },
      { name: 'Day pass', bg: '#fde68a', fg: '#1c1917' },
      { name: 'Guest' },
      { name: 'Trial', bg: '#1d3aba', fg: '#ffffff' },
      { name: 'Staff', bg: '#111827', fg: '#f9fafb' },
      { name: 'Class pack', bg: '#be185d', fg: '#ffffff' },
      { name: 'Annual', bg: '#365314', fg: '#ecfccb' },
      { name: 'Family', bg: '#7c2d12', fg: '#ffedd5' },
    ]
      .slice(0, max ? 8 : 3)
      .map((t, i) => (max ? { ...t, name: worst(`${t.name} ${i}`, 40) } : t)),
    anyPass: false,
    forms: ['wallet', 'page', 'card', 'paper'],
    doorRows: all
      ? withGreenlight(doorRows(SETTINGS, 15), ['badge', 'remote', 'pin'])
      : doorRows(SETTINGS, 15),
    offline: 'decide',
    approvers: Array.from({ length: max ? 6 : 2 }, (_, i) => ({
      name: max ? worst(`Manager ${i}`, 80) : `Manager ${String.fromCharCode(65 + i)}`,
      role: i < 4 ? ('manager' as const) : ('desk' as const),
    })),
    modules:
      max || all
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
            ...(all ? (['livecode', 'marquee', 'counter', 'pickup', 'house_rules'] as const) : []),
          ]
        : [],
    ...(all
      ? {
          codes: ['live', 'secure-nfc', 'basic-nfc', 'typed', 'print'],
          greenlight: ['badge', 'remote', 'pin'],
        }
      : {}),
    setup: {
      roles: ['scanner', 'desk', 'kiosk'],
      houseRules: max
        ? Array.from({ length: 6 }, (_, i) => worst(`Rule ${i + 1}.`, 80))
        : ['Match the face to the photo on every green.'],
      contacts: max
        ? Array.from({ length: 6 }, (_, i) => worst(`Contact ${i + 1}`, 80))
        : ['Front desk 555-0100'],
    },
  };
}
