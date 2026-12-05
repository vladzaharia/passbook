import type { AdminIncident } from '../queries.ts';

/** How long an update, and a resolved incident's title, stay editable. The server enforces it. */
export const EDIT_WINDOW_MS = 86_400_000;
export const BODY_MAX = 600;
export const UPDATES_MAX = 50;

type Update = AdminIncident['updates'][number];

export const isOpen = (i: AdminIncident) => i.resolvedAt === null && i.withdrawnAt === null;
export const isWithdrawn = (i: AdminIncident) => i.withdrawnAt !== null;

/** Edits the server has refused as closed, kept for the life of the page whatever the client clock says. */
export interface Closures {
  title: boolean;
  updates: ReadonlySet<string>;
}
export const NO_CLOSURES: Closures = { title: false, updates: new Set() };

/** What a refused write was about: the title, or one update. */
export type Scope = { title: true } | { updateId: string };
/** Called when the server refuses a write: the page reloads, and a closed edit is remembered. */
export type OnRefused = (cause?: unknown, scope?: Scope) => void;

export const canEditUpdate = (
  i: AdminIncident,
  u: Pick<Update, 'id' | 'postedAt'>,
  now: number,
  closed: Closures = NO_CLOSURES,
) => !isWithdrawn(i) && !closed.updates.has(u.id) && now - u.postedAt < EDIT_WINDOW_MS;

export const canEditTitle = (i: AdminIncident, now: number, closed: Closures = NO_CLOSURES) =>
  !isWithdrawn(i) &&
  !closed.title &&
  (i.resolvedAt === null || now - i.resolvedAt < EDIT_WINDOW_MS);

/** The title's edit window has a time to show: resolved, not withdrawn, still open and not refused. */
export const titleEditableUntil = (
  i: AdminIncident,
  now: number,
  closed: Closures = NO_CLOSURES,
): number | null =>
  i.resolvedAt !== null && canEditTitle(i, now, closed) ? i.resolvedAt + EDIT_WINDOW_MS : null;

/** The 50th update is the last: only Resolved may follow it. */
export const isFull = (i: AdminIncident) => i.updates.length >= UPDATES_MAX;

/** Organizations can change on an open, targeted incident. */
export const canEditOrgs = (i: AdminIncident) => isOpen(i) && i.audience === 'orgs';

/** The oldest update's author opened it. */
export const openedBy = (i: AdminIncident) => i.updates.at(-1)?.postedByLabel ?? null;

export const overBy = (text: string) => Math.max(0, text.trim().length - BODY_MAX);
