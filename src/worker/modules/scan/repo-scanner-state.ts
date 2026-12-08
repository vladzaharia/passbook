import type { Mode } from '../../../shared/contracts/common.ts';
import type { Grant, GrantedStatement } from '../../platform/authority.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { CLEAR_STAFF_BINDING } from './staff-binding-clear.ts';

/** The mode move is the one write that sets `mode`; the new value is validated input, not a tenant. A pending pair code dies with the move. */
export const addScannerMode = (
  g: Grant,
  id: string,
  moveTo: Mode,
  detach: boolean,
  now: number,
  settings?: string,
): GrantedStatement =>
  g.update('scanners', {
    set: {
      mode: moveTo,
      ...(detach ? { event_id: null } : {}),
      ...(settings === undefined ? {} : { settings }),
      updated_at: maxNow(now),
      pair_code_hash: null,
      pair_expires_at: null,
    },
    inc: ['setup_revision'],
    where: { id },
    require: 'one',
  });

/** Revoking keeps the token columns, so the old device hears SCANNER_REVOKED. A pending code dies too. */
export const addScannerRevoke = (
  g: Grant,
  id: string,
  now: number,
  reason?: string,
  opts: { require?: boolean } = {},
): GrantedStatement =>
  g.update('scanners', {
    set: {
      revoked_at: now,
      revoked_reason: reason ?? null,
      updated_at: maxNow(now),
      pair_code_hash: null,
      pair_expires_at: null,
      ...CLEAR_STAFF_BINDING,
    },
    where: { id, revoked_at: null },
    ...(opts.require === false ? {} : { require: 'one' as const }),
  });
