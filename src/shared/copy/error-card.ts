import {
  DOCS,
  type ErrorAudience,
  type ErrorCardCopy,
  LOG,
  MY_PASSES,
  OVERVIEW,
  type Row,
} from './error-card-actions';
import { ROWS } from './error-card-rows';

export type { ErrorAction, ErrorAudience, ErrorCardCopy } from './error-card-actions';

/**
 * What an error card says to one audience: the Console's words, with the audience's own where they
 * differ. A developer keeps the reference and log actions unless the row names others; a holder's
 * Overview is My passes. `{org}` and `{time}` are filled by the card.
 */
export function errorCardCopy(slug: string, audience: ErrorAudience): ErrorCardCopy {
  const row = ROWS[slug] ?? (ROWS.unknown as Row);
  if (audience === 'console') return row.base;
  const over = row[audience];
  const out = { ...row.base };
  if (audience === 'developer' && !(over && 'primary' in over)) {
    out.primary = DOCS;
    out.secondary = LOG;
  }
  if (audience === 'holder') {
    if (out.primary === OVERVIEW) out.primary = MY_PASSES;
    if (out.secondary === OVERVIEW) out.secondary = MY_PASSES;
  }
  const merged = { ...out, ...over };
  // A page people can only fix by acting (reload, sign in) keeps that action for developers.
  const act0 = row.base.primary?.id;
  if (
    audience === 'developer' &&
    !(over && 'primary' in over) &&
    (act0 === 'reload' || act0 === 'sign-in')
  ) {
    merged.primary = row.base.primary;
    merged.secondary = DOCS;
  }
  return merged;
}
