import { stateClashesWithBrand } from '../../lib/state-brand.ts';
import { BuddySeat, buddyVisible, inBand } from './buddy-seat.tsx';
import { Brand, Copy } from './chrome.tsx';
import type { LayerContent } from './content.ts';
import { Cue } from './cue.tsx';
import { DEFAULT_READER_EDGE, welcomeOf } from './idle.ts';
import { PausedBody } from './idle.tsx';
import { LiveCodeDock } from './livecode-dock.tsx';
import { layerHooks, PRESETS } from './presets/index.ts';
import { ValidatorBody } from './validator.tsx';
import { slotOf } from './words.ts';

export type { LayerContent } from './content.ts';

/** The lit route edge of V3's rail style: the guest's left is the screen's left. */
function Rail({ side }: { side: 'l' | 'r' }) {
  return (
    <div className="rail" data-side={side} aria-hidden="true">
      {[0, 1, 2].map((n) => (
        <svg key={n} viewBox="0 0 24 24" focusable="false" aria-hidden="true">
          <path d="M5 12h14M13 6l6 6-6 6" />
        </svg>
      ))}
    </div>
  );
}

/**
 * One full-display layer: brand header, the verdict body, and the frame. The live one carries the
 * announced `.cstage-copy`; a leaving one is hidden from assistive tech and has no live region.
 */
export function Layer({
  c,
  cls,
  live,
  over,
}: {
  c: LayerContent;
  cls: string;
  live: boolean;
  /** A leaving layer that sits on top of the new one while it fades. */
  over?: boolean;
}) {
  const slot = slotOf(c);
  const idle = slot.kind === 'idle';
  const paused = idle && c.paused === true;
  const edge = c.edge ?? DEFAULT_READER_EDGE;
  const nfc = c.nfc ?? false;
  // The cue is the content the preset's cue slot waits for; every preset draws it there.
  // The seal draws only on a verified entry, in the verdict group (Extras), never on a hold or pause.
  const sealed =
    c.seal === true &&
    !paused &&
    (slot.kind === 'in' || slot.kind === 'out' || slot.kind === 'review');
  // The cue drops its words only where the preset draws the modules slot beside it.
  const bare = c.howto === true && !!(c.preset && PRESETS[c.preset]?.modules);
  const content: LayerContent = {
    ...(idle && !paused
      ? {
          ...c,
          title: welcomeOf(nfc, c.title),
          cue: c.cue ?? <Cue edge={edge} nfc={nfc} bare={bare} />,
        }
      : c),
    seal: sealed,
  };
  const preset = c.preset ? PRESETS[c.preset] : undefined;
  // Receipt, Frame and the verdict styles (MQ4) hang on the layer as hooks, not as a PRESETS entry.
  const h = paused ? null : layerHooks(c);
  const frame = h?.frame ?? slot.frame;
  // A brand colour that reads as the verdict's own colour must not tint it: the system frame stays.
  // A partial is amber on every preset, hooked or not; it never reads as a plain ok.
  const tone = h?.tone ?? (c.partial && slot.kind === 'in' ? 'warn' : slot.tone || undefined);
  const seat = buddyVisible({
    preset: c.preset,
    buddy: c.buddy,
    whiteLabel: c.whiteLabel,
    duo: c.duo,
  });
  const clash = tone !== undefined && c.brand !== undefined && stateClashesWithBrand(c.brand, tone);
  return (
    <div
      className={`layer ${cls}${preset ? ` ${preset.cls}` : ''}${h ? ` ${h.cls}` : ''}`}
      data-tone={tone}
      {...(clash ? { 'data-brand': 'system' } : {})}
      data-bg={h?.bg ?? slot.bg}
      data-slot={slot.kind}
      {...(seat
        ? {
            [inBand(c.preset) ? 'data-seat-band' : 'data-seat']: '',
            'data-side': edge === 'left' ? 'l' : 'r',
          }
        : {})}
      data-preset={c.preset}
      data-pill={content.seal ? '' : undefined}
      data-rail={h?.v?.rail}
      data-edge={idle && !paused && !(h?.Body && c.preset === 'frame') ? edge : undefined}
      {...(over ? { 'data-under': '' } : {})}
      {...(live ? {} : { 'aria-hidden': true })}
    >
      {preset?.Layout && !paused ? (
        <preset.Layout c={content} live={live} />
      ) : (
        <>
          {preset && !preset.header ? null : <Brand c={c} />}
          <Copy live={live}>
            {paused ? (
              <PausedBody />
            ) : h?.Body ? (
              <h.Body c={content} h={h} />
            ) : preset ? (
              <preset.Body c={content} />
            ) : (
              <ValidatorBody c={content} />
            )}
          </Copy>
        </>
      )}
      {content.seal && c.preset !== 'frame' ? (
        <LiveCodeDock admit={slot.kind === 'in' && !c.partial} />
      ) : null}
      {seat && live ? <BuddySeat c={content} /> : null}
      {h?.v?.rail ? <Rail side={h.v.rail} /> : null}
      {frame ? (
        <>
          <i className="bloom" />
          <div className="fr" />
        </>
      ) : null}
    </div>
  );
}
