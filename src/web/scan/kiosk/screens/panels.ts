import type { entriesOf } from '../reduce.ts';

/** Panels that exist. An action shows only when its settings entry is on and its panel is built. */
export interface KioskPanels {
  lookup: boolean;
  code: boolean;
  walkin: boolean;
  help: boolean;
}

/** Find me, Leaving, the code, the walk-in and Help are built; the package that adds another flips its entry. */
export const KIOSK_PANELS: KioskPanels = { lookup: true, code: true, walkin: true, help: true };

export type KioskEntries = ReturnType<typeof entriesOf>;

/** The home actions the guest may use now. */
export const actionsOf = (entries: KioskEntries, panels: KioskPanels) => ({
  findMe: entries.findMe && panels.lookup,
  code: entries.code && panels.code,
  walkIn: entries.walkIn && panels.walkin,
  leaving: entries.leaving && panels.lookup,
  help: panels.help,
});
