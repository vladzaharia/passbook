import type { AdminIncident } from '../queries.ts';

/** How long an update, and a resolved incident's title, stay editable. The server enforces it. */
export const EDIT_WINDOW_MS = 86_400_000;
export const BODY_MAX = 600;
export const UPDATES_MAX = 50;

type Update = AdminIncident['updates'][number];

export const isOpen = (i: AdminIncident) => i.resolvedAt === null && i.withdrawnAt === null;
export const isWithdrawn = (i: AdminIncident) => i.withdrawnAt !== null;

export const canEditUpdate = (i: AdminIncident, u: Pick<Update, 'postedAt'>, now: number) =>
  !isWithdrawn(i) && now - u.postedAt < EDIT_WINDOW_MS;

export const canEditTitle = (i: AdminIncident, now: number) =>
  !isWithdrawn(i) && (i.resolvedAt === null || now - i.resolvedAt < EDIT_WINDOW_MS);

/** Organizations can change on an open, targeted incident. */
export const canEditOrgs = (i: AdminIncident) => isOpen(i) && i.audience === 'orgs';

/** The oldest update's author opened it. */
export const openedBy = (i: AdminIncident) => i.updates.at(-1)?.postedByLabel ?? null;

export const overBy = (text: string) => Math.max(0, text.trim().length - BODY_MAX);
