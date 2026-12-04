import { CATALOG_HOLD_COPY as COPY } from '../../shared/copy/catalog-hold.ts';
import { notice } from './org-closed.ts';

/** To every platform admin when a catalog publish that raises a gate is held. `link` opens the version to cancel. */
export const catalogHoldEmail = (
  base: string,
  v: { version: number; keys: string[]; orgs: number; at: number },
  link: string,
) =>
  notice(
    base,
    COPY.subject(v.version),
    COPY.body(v.version, v.keys, v.orgs, v.at),
    undefined,
    COPY.title,
    { href: link, label: COPY.action },
  );

/** To every platform admin when a hold is cancelled because a preset edit raised more than was announced. */
export const catalogHoldGrewEmail = (
  base: string,
  v: { version: number; keys: string[] },
  link: string,
) =>
  notice(
    base,
    COPY.grewSubject(v.version),
    COPY.grewBody(v.version, v.keys),
    undefined,
    COPY.grewTitle,
    { href: link, label: COPY.action },
  );
