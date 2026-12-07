import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { formatTime, formatWeekdayTime } from '../../lib/format.ts';
import { InfoLine } from './info-line.tsx';
import type { ModuleSize } from './types.ts';

export interface EventProps {
  name: string;
  /** Epoch ms. */
  startsAt?: number | null;
  /** Epoch ms; shown as "Doors 7 PM" when present. */
  doorsAt?: number | null;
  /** The org's zone. */
  timeZone: string;
  size?: ModuleSize;
  className?: string;
}

/** M4. Event name, start and doors in the org zone. A blank name renders nothing. */
export function EventInfo({
  name,
  startsAt,
  doorsAt,
  timeZone,
  size = 'M',
  className,
}: EventProps) {
  const title = name.trim();
  if (!title) return null;
  const tail = [
    startsAt == null ? '' : formatWeekdayTime(startsAt, timeZone),
    doorsAt == null ? '' : CUSTOMER_COPY.doorsAt.replace('{time}', formatTime(doorsAt, timeZone)),
  ].filter(Boolean);
  return (
    <InfoLine icon="cal" label={CUSTOMER_COPY.event} kind="event" size={size} className={className}>
      <b>{title}</b>
      {tail.length > 0 ? <em>{tail.join(' · ')}</em> : null}
    </InfoLine>
  );
}
