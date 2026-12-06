import { Glyph } from '../glyphs.tsx';
import type { Route, VGlyph } from '../presets/types.ts';

const PATHS: Partial<Record<VGlyph, string>> = {
  go: 'M12 20V5M6 11l6-6 6 6',
  cc: 'M8.2 12.4l2.7 2.7 5-5.6',
  staff: 'M5.5 20v-1.2a6.5 6.5 0 0113 0V20M13.5 15.8h3',
  hand: 'M8 12.5V6a1.5 1.5 0 013 0v5m0-6a1.5 1.5 0 013 0v6m0-4.5a1.5 1.5 0 013 0V15a6 6 0 01-6 6h-.6a5.5 5.5 0 01-4.3-2.1L4.5 15.2a1.4 1.4 0 012.1-1.8L8 15',
  wave: 'M8 11.5V6.5a1.4 1.4 0 012.8 0V11m0-5.8a1.4 1.4 0 012.8 0V11m0-4a1.4 1.4 0 012.8 0v6.5a6.6 6.6 0 01-6.6 6.6h-.3A5.6 5.6 0 015 17.6l-1.6-3.3a1.4 1.4 0 012.5-1.3L8 15M19.5 4.5c1 .8 1.6 1.9 1.8 3.2',
  ticket: 'M3.5 7.5h17V10a2 2 0 000 4v2.5h-17V14a2 2 0 000-4z',
  dopen: 'M4 20.5h16M7 20.5V3.5h10v17M7 3.5l6 2.2v16M11 12.5v1',
};

const OWN = new Set<VGlyph>(Object.keys(PATHS) as VGlyph[]);

/** The verdict mark: MQ1's disc for its own icons, plus the style icons. Routes turn the one arrow. */
export function VerdictGlyph({
  name,
  route,
  partial,
}: {
  name: VGlyph;
  route?: Route | undefined;
  partial?: boolean | undefined;
}) {
  if (!OWN.has(name)) {
    const mark = <Glyph name={name as 'check'} />;
    return partial ? (
      <span className="gwrap" data-partial="">
        {mark}
      </span>
    ) : (
      mark
    );
  }
  return (
    <div
      className={`gl${route ? ` rt-${route}` : ''}`}
      aria-hidden="true"
      {...(partial ? { 'data-partial': '' } : {})}
    >
      <svg viewBox="0 0 24 24" focusable="false" aria-hidden="true">
        {name === 'cc' ? <circle cx="12" cy="12" r="8.6" /> : null}
        {name === 'staff' ? <circle cx="12" cy="7.5" r="3.4" /> : null}
        <path d={PATHS[name]} />
        {name === 'ticket' ? <path d="M15 7.5v9" strokeDasharray="1.6 2.2" /> : null}
      </svg>
    </div>
  );
}
