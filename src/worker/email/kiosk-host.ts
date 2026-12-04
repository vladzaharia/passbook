import { notice } from './org-closed.ts';

interface Arrival {
  /** "Sam L.": first name and last initial; never contact details. */
  guest: string;
  /** The kiosk or location. */
  place: string;
  at: number;
  zone: string;
  clock24: boolean;
}

const timeOf = (a: Arrival) =>
  new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: a.clock24 ? 'h23' : 'h12',
    timeZone: a.zone,
  }).format(a.at);

/** To the host a guest came to see. */
export function kioskHostEmail(base: string, org: string, a: Arrival) {
  const line = `${a.guest} has arrived at ${a.place}`;
  return notice(base, line, `${line} at ${timeOf(a)}.`, org, 'Arrival');
}
