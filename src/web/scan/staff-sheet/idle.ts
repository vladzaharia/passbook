/** The staff sheet and its PIN pad close after this long without a touch. Lobby's value; every device that hosts the sheet uses it. */
export const STAFF_SHEET_IDLE_MS = 20_000;

/** Pause and Resume read the same on every device. */
export const STAFF_SHEET_LABELS = { pause: 'Pause', resume: 'Resume' } as const;

/** Hold the top-left corner, over the logo, this long to open the staff PIN pad. */
export const STAFF_HOLD_MS = 2000;
