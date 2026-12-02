/** A device reading; when it is last reported rather than live, muted. The age shows once, on Last seen. */
export function KioskReading({ text, stale }: { text: string; stale: boolean }) {
  if (!stale) return <>{text}</>;
  return (
    <span className="text-fg-muted" data-stale="">
      {text}
    </span>
  );
}
