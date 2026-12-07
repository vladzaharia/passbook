import type { CustomerSub } from '../../../shared/copy/scan-customer.ts';
import { SCREEN, type ScreenTone } from '../result/screen-look.ts';
import type { LayerContent, PresetId } from './content.ts';
import { usePreset } from './defaults.ts';
import { Layer } from './layer.tsx';
import type { MarqueeExtras } from './presets/types.ts';
import './shared.css';
import './type.css';
import './stage.css';
import './verdict.css';
import './motion.css';
import './idle.css';
import { useBurnIn } from './burn-in.ts';
import { type IdleClock, realClock } from './clock.ts';
import { type ReaderEdge, useIdlePhase } from './idle.ts';
import './presets/presets.css';
import './styles/styles.css';
import { useHandoff } from './use-handoff.ts';

/**
 * A Screen's props. There is no `actions`, `onLetIn` or `onCancel`: a Screen never acts. Chrome has the
 * org mark and name, never an avatar.
 */
export interface MarqueeScreenProps extends MarqueeExtras {
  tone: ScreenTone;
  replay: number;
  brandName: string;
  logoUrl: string | null;
  title?: string | undefined;
  /** An amount under review: the words and the figure, which rolls when it changes. */
  draft?: { label: string; value: string } | undefined;
  /** The draft is fading out: it was cancelled. */
  leaving?: boolean | undefined;
  /** The idle reader cue (MQ5), drawn in the preset's cue slot. */
  cue?: React.ReactNode;
  /** The idle info modules (MQ7), drawn in the preset's modules slot. */
  modules?: React.ReactNode;
  /** Draw the Already-in card instead of the tone's own. */
  hold?: boolean | undefined;
  /** The greeting line under the verdict, for example "Hi, Sam". */
  eyebrow?: string | undefined;
  /** The one line under the greeting. */
  note?: string | undefined;
  /** A public card's only reason line: one of the allowed customer subs, never free text. */
  sub?: CustomerSub | undefined;
  /** Staff paused the screen: "Back soon" with no data. */
  paused?: boolean | undefined;
  /** The edge that faces the reader (top by default). */
  edge?: ReaderEdge | undefined;
  /** The device reports NFC. */
  nfc?: boolean | undefined;
  /** The staff sheet, hotspot and the rest of the chrome staff use. Never part of a verdict. */
  staff?: React.ReactNode;
  /** Time seam for the attract dwell and the pixel shift. */
  clock?: IdleClock | undefined;
  /** Which layout to draw; when absent, the dev override or the default for the window's size. */
  preset?: PresetId | undefined;
  /** Details beside the verdict, for the presets that have room (Split, Desk). */
  rows?: LayerContent['rows'];
  /** Art for the poster pane (Split, Desk). */
  poster?: LayerContent['poster'];
  /** The org's time zone, for the Desk clock. */
  timeZone?: LayerContent['timeZone'];
  style?: React.CSSProperties | undefined;
}

/**
 * The Customer screen: P1 Validator. The verdict word and glyph paint on the first frame; the frame and
 * wash move around them. Held and refused cards are anonymous: the person and the reason never reach a
 * public wall.
 */
export function MarqueeScreen({
  style,
  staff,
  clock = realClock,
  preset: chosen,
  ...rest
}: MarqueeScreenProps) {
  // A verdict style is drawn on the Validator, not on the size's preset, unless one was picked.
  const preset = usePreset(chosen, !rest.vstyle);
  const brand = (style as { '--scan-org-accent'?: string } | undefined)?.['--scan-org-accent'];
  const content = { ...rest, preset, brand };
  const handoff = useHandoff(content);
  const look = SCREEN[content.tone];
  const resting = content.paused || content.tone === 'ready';
  const phase = useIdlePhase(resting && !content.paused, clock);
  const shift = useBurnIn(resting, clock);
  const vars = {
    ...style,
    '--mq-dx': `${shift.x}px`,
    '--mq-dy': `${shift.y}px`,
  } as React.CSSProperties;
  return (
    <main
      className="cstage mq"
      data-testid="duo-customer-display"
      data-status={content.tone}
      data-signal={look.signal}
      data-phase={phase}
      {...(resting ? { 'data-resting': '' } : {})}
      style={vars}
    >
      <div className="mq-layers">
        {handoff.old ? (
          <Layer
            key="old"
            c={handoff.old}
            cls={`to-${handoff.kind}`}
            live={false}
            over={handoff.under}
          />
        ) : null}
        <Layer
          key={`${content.tone}-${content.replay}-${content.paused ? 'p' : ''}`}
          c={phase === 'attract' ? { ...content, asleep: true } : content}
          cls={`tn-${handoff.kind}`}
          live
        />
      </div>
      {staff}
    </main>
  );
}
