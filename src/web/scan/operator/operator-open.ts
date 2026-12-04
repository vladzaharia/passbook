import type { RecordRef } from './operator-model.ts';

/** True while the machine is working a scan or showing its answer. */
export const scanLive = (loop: { s: string }) =>
  loop.s === 'checking' ||
  loop.s === 'member' ||
  loop.s === 'reviewing' ||
  loop.s === 'applying' ||
  loop.s === 'verdict';

export type From = Extract<RecordRef, { kind: 'pass' }>['from'];

/** `primary-if-check-in`: run the pass's open check in at once; otherwise the record just opens. */
export interface OpenOptions {
  run?: 'primary-if-check-in';
  /** The row that opened it, so Back returns there: a tap does not focus the row. */
  opener?: string | undefined;
}

/** A code a scan could have read: no spaces, a digit in it, four or more characters. */
export const codeLike = (q: string) => /^[^\s@]{4,}$/.test(q) && /\d/.test(q);
