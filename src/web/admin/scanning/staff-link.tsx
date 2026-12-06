import './staff-link.css';
import { Link2 } from 'lucide-react';
import { BADGE_ADMIN_COPY as C } from './badges/badge-copy.ts';
import type { ScanStaff } from './staff-dialogs.tsx';

const same = (person: ScanStaff): boolean =>
  Boolean(person.link?.name && person.link.name === person.name);

/** The same name as the staff name: a small link icon, inline after the name. */
export function linkIcon(person: ScanStaff) {
  return same(person) ? (
    <Link2 role="img" aria-label={C.linkedPerson} className="wl-si-link" />
  ) : undefined;
}

/** The linked name on its own line, only when it differs from the staff name. */
export function linkPart(person: ScanStaff) {
  if (!person.link || same(person)) return null;
  return (
    <>
      <Link2 aria-hidden className="shrink-0" />
      <span className="truncate">{person.link.name ?? C.anonLink}</span>
    </>
  );
}
