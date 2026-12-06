import type { GlyphName } from './slots.ts';

const PATHS: Record<GlyphName, string> = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  door: 'M10 4H6v16h4M14 8l4 4-4 4M18 12H9',
  bell: 'M3 19.5h18M5.5 19.5a6.5 6.5 0 0113 0M12 8.5V6m-2.2 0h4.4',
  undo: 'M9 14L4 9l5-5M4 9h9a6 6 0 010 12h-3',
  dots: '',
};

/** The verdict mark: a disc in the frame colour with a round-capped stroke icon. */
export function Glyph({ name }: { name: GlyphName }) {
  return (
    <div className="gl" aria-hidden="true">
      {/* biome-ignore lint/a11y/noSvgWithoutTitle: decorative, the parent is aria-hidden */}
      <svg viewBox="0 0 24 24" focusable="false">
        {name === 'dots' ? (
          [5.5, 12, 18.5].map((x) => (
            <circle key={x} cx={x} cy="12" r="1.8" fill="currentColor" stroke="none" />
          ))
        ) : (
          <path d={PATHS[name]} />
        )}
      </svg>
    </div>
  );
}

export function ClockIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}
