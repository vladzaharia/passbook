import type { AcceptedCodeKind } from '../../../shared/contracts/accepted-codes.ts';
import type { ScannerSettings } from '../../../shared/contracts/scan.ts';
import { ACCEPTED_CODE_LABEL } from '../../../shared/copy/accepted-codes.ts';
import { PRINT_STOCK } from '../../../shared/copy/print-stock.ts';
import { SCAN_HELP_COPY } from '../../../shared/copy/scan-help.ts';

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
  codes: 'Codes: {kinds}.',
  greenlight: { label: 'Greenlight', badge: 'BadgeIn', remote: 'Remote', pin: 'PIN' },
  greenlightBody: '{modes}. Keep scanning.',
  tagBody: '{tier}: hold it flat. Lost: keep it.',
  wontScanTyped: 'Screen brighter, tilt. Then type the pass code.',
  callManager: 'Stuck? Tap {button}.',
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

export const fill = (
  s: string,
  n: number | string,
  key: 'n' | 'm' | 'org' | 'kinds' | 'tier' | 'modes' = 'n',
) => s.replace(`{${key}}`, String(n));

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

export type GreenlightMode = 'badge' | 'remote' | 'pin';

/** "BadgeIn, Remote or PIN": the ways a Greenlight is given at this door. */
export function greenlightWords(modes: readonly GreenlightMode[]): string {
  const w = modes.map((m) => KIT_PRINT_COPY.greenlight[m]);
  return w.length < 2 ? (w[0] ?? '') : `${w.slice(0, -1).join(', ')} or ${w[w.length - 1]}`;
}

/** The "This door" rows with the Greenlight modes ahead of Undo; unchanged when the door gives none. */
export function withGreenlight(rows: DoorRow[], modes: readonly GreenlightMode[]): DoorRow[] {
  if (modes.length === 0) return rows;
  const row = { label: KIT_PRINT_COPY.greenlight.label, value: greenlightWords(modes) };
  return [...rows.slice(0, -1), row, ...rows.slice(-1)];
}

/** Prints say "pass code" for the typed code; its product name is still open. */
const PRINT_CODE_LABEL: Record<AcceptedCodeKind, string> = {
  ...ACCEPTED_CODE_LABEL,
  typed: 'pass code',
};

/** "LiveCode, TrueTag and pass code": the code kinds the door accepts, in contract order. */
export const codeWords = (kinds: readonly AcceptedCodeKind[]): string =>
  kinds.length < 2
    ? (PRINT_CODE_LABEL[kinds[0] as AcceptedCodeKind] ?? '')
    : `${kinds
        .slice(0, -1)
        .map((k) => PRINT_CODE_LABEL[k])
        .join(', ')} and ${PRINT_CODE_LABEL[kinds[kinds.length - 1] as AcceptedCodeKind]}`;

export const callManagerLine = (): string =>
  KIT_PRINT_COPY.callManager.replace('{button}', SCAN_HELP_COPY.requester.callManager);
