import { RelTime } from '../../../ui/rel-time.tsx';

/** A device reading; when it is last reported rather than live, muted, with when it was reported. */
export function KioskReading({
  text,
  stale,
  at,
  now,
}: {
  text: string;
  stale: boolean;
  at: number | null | undefined;
  now: number;
}) {
  if (!stale || at == null) return <>{text}</>;
  return (
    <span className="text-fg-muted" data-stale="">
      {text} · <RelTime at={at} now={now} />
    </span>
  );
}
