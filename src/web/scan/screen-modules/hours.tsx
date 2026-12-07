import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { formatTime, formatWeekdayTime, todayKey } from '../../lib/format.ts';
import { InfoLine } from './info-line.tsx';
import type { HoursKind, ModuleSize } from './types.ts';

export interface HoursProps {
  kind: HoursKind;
  /** Epoch ms. Null or absent renders nothing. */
  at?: number | null;
  /** The org's zone. */
  timeZone: string;
  /** Epoch ms of now; "opens" shows the weekday when it is not today. */
  now?: number;
  size?: ModuleSize;
  className?: string;
}

const LINE: Record<HoursKind, string> = {
  openUntil: CUSTOMER_COPY.openUntil,
  opensAt: CUSTOMER_COPY.opensAt,
  goodUntil: CUSTOMER_COPY.goodUntil,
  doorsAt: CUSTOMER_COPY.doorsAt,
};

/** M3. Today's hours in the org zone; never a countdown. Empty input renders nothing. */
export function Hours({ kind, at, timeZone, now, size = 'M', className }: HoursProps) {
  if (at == null) return null;
  const sameDay = now == null || todayKey(timeZone, now) === todayKey(timeZone, at);
  const time = sameDay ? formatTime(at, timeZone) : formatWeekdayTime(at, timeZone);
  return (
    <InfoLine
      icon="clock"
      label={CUSTOMER_COPY.hours}
      kind="hours"
      size={size}
      className={className}
    >
      <b>{LINE[kind].replace('{time}', time)}</b>
    </InfoLine>
  );
}
