import type { ReactNode } from 'react';
import { DisplayRowView } from '../../display/panel.tsx';
import '../../display/display.css';
import './parts.css';
import type { LayerContent } from '../content.ts';
import { ClockIcon } from '../glyphs.tsx';
import { slotWords } from '../words.ts';
import { CueSlot, ModulesSlot } from './slots.tsx';

/**
 * The poster pane. Posters (G6) are not in this wave: a layer's `poster` replaces the fixture art,
 * and nothing else in a preset knows what is inside.
 */
export function PosterPane({ art }: { art?: ReactNode | undefined }) {
  return (
    <div className="mq-pane mq-poster" aria-hidden="true">
      {art ?? <FixtureArt />}
    </div>
  );
}

function FixtureArt() {
  return (
    <svg
      viewBox="0 0 100 160"
      preserveAspectRatio="xMidYMid slice"
      role="presentation"
      focusable="false"
    >
      <rect width="100" height="160" className="pa-bg" />
      <circle cx="74" cy="34" r="16" className="pa-sun" />
      <path d="M0 112 28 70l22 30 18-22 32 40v42H0Z" className="pa-hill" />
      <path d="M0 130 36 98l26 26 14-12 24 24v24H0Z" className="pa-near" />
      <rect x="12" y="14" width="44" height="7" rx="3.5" className="pa-bar" />
      <rect x="12" y="26" width="28" height="7" rx="3.5" className="pa-bar2" />
    </svg>
  );
}

/** The details beside a verdict, drawn with the display's own field rows. */
export function DetailRows({ rows }: { rows: NonNullable<LayerContent['rows']> }) {
  return (
    <div className="mq-pane mq-rows sd">
      {rows.map((r) => (
        <DisplayRowView
          key={r.label}
          row={{
            type: 'field',
            id: r.label,
            label: r.label,
            value: r.value,
            icon: null,
            strong: true,
          }}
        />
      ))}
    </div>
  );
}

/**
 * The idle body shared by Split and Desk: welcome, the hours line, and two empty slots for the
 * Accepted here module (MQ7) and the reader cue (MQ5). The Buddy sits with the cue.
 */
export function IdleBody({ c, buddy }: { c: LayerContent; buddy: ReactNode }) {
  const { words } = slotWords(c);
  return (
    <div className="bdy idle">
      <div className="tx">
        <h1 className="hl">{words}</h1>
        {c.note ? (
          <p className="ln">
            <ClockIcon />
            {c.note}
          </p>
        ) : null}
      </div>
      <ModulesSlot c={c} />
      <div className="mq-bfoot">
        <CueSlot c={c} />
        {buddy}
      </div>
    </div>
  );
}
