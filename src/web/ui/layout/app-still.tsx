/**
 * The Buddy's still for the two cards that must draw with no network: offline (unplugged) and
 * stale-app (an update arrow). Inline in the entry chunk; the full scenes load later, if at all.
 */
export function AppStill({ kind }: { kind: 'offline' | 'stale-app' }) {
  return (
    <svg
      viewBox="0 0 96 80"
      width="144"
      height="120"
      aria-hidden="true"
      focusable="false"
      data-still={kind}
      className="text-fg"
    >
      <rect
        x="16"
        y="30"
        width="64"
        height="36"
        rx="9"
        fill="var(--pk-surface-raised)"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      <rect x="36" y="37" width="24" height="16" rx="7" fill="var(--pk-accent)" />
      <path
        d="M45.5 47.5q2.5 2 5 0"
        fill="none"
        stroke="var(--pk-accent-on)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      {kind === 'offline' ? (
        <path
          d="M40 22l8-8 8 8M48 14v8M34 10l28 28"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      ) : (
        <path
          d="M60 18a14 14 0 1 0 4 10M64 12v8h-8"
          fill="none"
          stroke="var(--pk-accent)"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}
