import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import { PRINT_STOCK } from '../../../shared/copy/print-stock.ts';

/** Print words only the kit uses; verdict, rule and situation words come from the shared copy. */
export const KIT_PRINT_COPY = {
  printed: 'Printed',
  edition: 'Ed.',
  page: 'Page {n} of {m}',
  reprint: 'Reprint when templates or door settings change.',
  more: '+{n} more',
  codePill: 'CODE',
  whoDecides: 'Who decides',
  sayThis: 'Say this',
  yes: 'Yes',
  showsCode: 'These show a code. Scan the code.',
  anyPassFrom: 'Any pass from {org}',
  noneAccepted: 'No passes accepted at this door.',
  forms: [
    { id: 'wallet', label: 'Wallet', icon: 'wallet' },
    { id: 'page', label: 'Pass page', icon: 'smartphone' },
    { id: 'card', label: PRINT_STOCK.card, icon: 'id-card' },
    { id: 'paper', label: PRINT_STOCK.paper, icon: 'file-text' },
  ],
  emailForm: { label: 'Email', icon: 'mail' },
  doorRows: {
    letInAgain: {
      label: 'Let in again',
      value: { anyone: 'Anyone', manager: 'Needs a Greenlight', never: 'Not here' },
    },
    offline: {
      label: 'Offline',
      value: { stop: 'Stop and hold', decide: 'Decide by eye', list: 'Offline list' },
    },
    photo: { label: 'Photo on screen' },
    full: { label: 'Full means full' },
    approvals: {
      label: 'Approvals',
      value: { managers: 'Managers', desk: 'Managers or desk lead' },
    },
    undo: { label: 'Undo', value: '{n} min' },
  },
} as const;

export const fill = (s: string, n: number | string, key: 'n' | 'm' | 'org' = 'n') =>
  s.replace(`{${key}}`, String(n));

export interface DoorRow {
  label: string;
  value: string;
}

/** The "This door" rows that apply to the session's settings, in print order. */
export function doorRows(
  settings: Pick<
    ScannerSettings,
    'letInAgain' | 'offline' | 'whenOffline' | 'showPhoto' | 'hardLimit' | 'approvals'
  >,
  undoMinutes: number,
): DoorRow[] {
  const c = KIT_PRINT_COPY.doorRows;
  const rows: DoorRow[] = [
    { label: c.letInAgain.label, value: c.letInAgain.value[settings.letInAgain] },
  ];
  if (settings.offline && settings.whenOffline)
    rows.push({ label: c.offline.label, value: c.offline.value[settings.whenOffline] });
  if (settings.showPhoto) rows.push({ label: c.photo.label, value: KIT_PRINT_COPY.yes });
  if (settings.hardLimit) rows.push({ label: c.full.label, value: KIT_PRINT_COPY.yes });
  rows.push({
    label: c.approvals.label,
    value: c.approvals.value[settings.approvals ?? 'managers'],
  });
  rows.push({ label: c.undo.label, value: fill(c.undo.value, undoMinutes) });
  return rows;
}
