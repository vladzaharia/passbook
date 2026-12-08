import { useRef } from 'react';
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
import { buddyVisible } from './buddy-seat.tsx';
import { useBurnIn } from './burn-in.ts';
import { type IdleClock, realClock } from './clock.ts';
import { DEFAULT_READER_EDGE, type ReaderEdge, useIdlePhase } from './idle.ts';
import { newSeatDoor, SeatDoorContext } from './seat-door.ts';
import './presets/presets.css';
import './styles/styles.css';
import { CheckingHandoff } from '../ui/checking/checking-handoff.tsx';
import { ReadingClockContext, useReadSince } from './reading-clock.ts';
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
  /** The `buddy` display setting; absent is the look's default. */
  buddy?: LayerContent['buddy'];
  /** White-label: no Buddy, no lane. */
  whiteLabel?: LayerContent['whiteLabel'];
  /** Duo: Buddy on the outside screen only. */
  duo?: LayerContent['duo'];
  /** The read in progress; the screen's reading clock restarts when it changes. Defaults to `replay`. */
  readId?: string | number | undefined;
  /** The screen itself has lost its live connection: the reading ticket asks for staff at once. */
  /** A gallery or test pins the reading clock instead of the screen's own. */
  readingClock?: { since: number; now: () => number } | undefined;
  style?: React.CSSProperties | undefined;
}

/**
 * The Customer screen: P1 Validator. The verdict word and glyph paint on the first frame; the frame and
 * wash move around them. Held and refused cards are anonymous: the person and the reason never reach a
 * public wall.
 */
/** Presets whose seat sits mid-screen in landscape, beside the words column or the poster. */
const MID_SEAT = new Set<string>(['split', 'desk']);

export function MarqueeScreen({
  style,
  staff,
  clock = realClock,
  preset: chosen,
  readId,
  readingClock,
  ...rest
}: MarqueeScreenProps) {
  // A verdict style is drawn on the Validator, not on the size's preset, unless one was picked.
  const preset = usePreset(chosen, !rest.vstyle);
  const brand = (style as { '--scan-org-accent'?: string } | undefined)?.['--scan-org-accent'];
  const content = { ...rest, preset, brand };
  const handoff = useHandoff(content);
  const checking = content.tone === 'checking';
  const ownSince = useReadSince(checking, readId ?? rest.replay);
  const reading = readingClock ?? (ownSince === null ? null : { since: ownSince, now: Date.now });
  const readClock = reading ? reading : null;
  const look = SCREEN[content.tone];
  const resting = content.paused || content.tone === 'ready';
  const phase = useIdlePhase(resting && !content.paused, clock);
  const shift = useBurnIn(resting, clock);
  const door = useRef(newSeatDoor(clock)).current;
  const seated = buddyVisible({
    preset,
    buddy: content.buddy,
    whiteLabel: content.whiteLabel,
    duo: content.duo,
  });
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
      {...(seated
        ? {
            'data-seat': '',
            'data-side': (content.edge ?? DEFAULT_READER_EDGE) === 'left' ? 'l' : 'r',
            'data-seat-at': MID_SEAT.has(preset ?? '') ? 'mid' : 'corner',
          }
        : {})}
      style={vars}
    >
      <CheckingHandoff
        active={checking}
        from=".mq-ticket .chk-mark"
        to=".mq-layers > .layer:last-child"
      />
      <SeatDoorContext.Provider value={door}>
        <ReadingClockContext.Provider value={readClock}>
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
        </ReadingClockContext.Provider>
      </SeatDoorContext.Provider>
      {staff}
    </main>
  );
}
