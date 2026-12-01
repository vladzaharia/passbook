/**
 * Keys on a focused list row. Who's in rows and roll-call rows carry `data-row-list`; the keys hook
 * asks which list has focus (`focusedRowList`) to widen "a record is open" for O, S and X, then
 * runs the command here. The letters still come through the quiet gate first, so a barcode burst
 * claims them before they act.
 */
export type RowList = 'inside' | 'roll';
export type RowCommand = 'out' | 'safe' | 'gone';

const BUTTON: Record<RowCommand, { list: RowList; selector: string }> = {
  out: { list: 'inside', selector: '.op-row-btn' },
  safe: { list: 'roll', selector: '.op-rc-btn[data-kind="safe"]' },
  gone: { list: 'roll', selector: '.op-rc-btn[data-kind="out"]' },
};

const focusedRow = (): HTMLElement | null =>
  document.activeElement?.closest<HTMLElement>('[data-row-list]') ?? null;

/** The list whose row holds focus, if one does. */
export const focusedRowList = (): RowList | null =>
  (focusedRow()?.getAttribute('data-row-list') as RowList | null) ?? null;

const mainOf = (row: Element | null | undefined) =>
  row?.querySelector<HTMLElement>('.op-row-main') ?? null;

/**
 * Press the focused row's own button, then put focus on the row that follows (else the one before),
 * so S then S walks a roll call. When the row's record is open, the record follows the focus.
 * False when no row of that list has focus, or its button is missing or disabled.
 */
export function actOnFocusedRow(command: RowCommand, held?: Element | null): boolean {
  // A deferred key acts on the row it was pressed on, not on wherever focus is when its timer fires.
  const row = held === undefined ? focusedRow() : held?.isConnected ? (held as HTMLElement) : null;
  const { list, selector } = BUTTON[command];
  if (!row || row.getAttribute('data-row-list') !== list) return false;
  const button = row.querySelector<HTMLButtonElement>(selector);
  if (!button || button.disabled) return false;
  const target = row.nextElementSibling ?? row.previousElementSibling;
  const follow = row.hasAttribute('data-selected');
  button.click();
  const next = mainOf(target);
  if (!next) return true;
  if (follow) next.click();
  next.focus();
  return true;
}

/** The run step for O, S and X: acts on a focused row. False for any other command or focus. */
export const actOnRowCommand = (command: string, held?: Element | null): boolean =>
  (command === 'out' || command === 'safe' || command === 'gone') && actOnFocusedRow(command, held);

/** The row focus is on, for a key that acts a moment later. */
export const rowOfFocus = (): Element | null => focusedRow();
