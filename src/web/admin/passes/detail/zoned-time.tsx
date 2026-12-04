import { formatAgo, formatDateTime, formatDateTimeIn } from '@/web/lib/format.ts';

/** "3 minutes ago", with the exact time on hover in the org's zone when the host knows it. */
export function At({ at, now, zone }: { at: number; now: number; zone: string | undefined }) {
  return (
    <time
      dateTime={new Date(at).toISOString()}
      title={zone ? formatDateTimeIn(at, zone) : formatDateTime(at)}
    >
      {formatAgo(at, now)}
    </time>
  );
}
