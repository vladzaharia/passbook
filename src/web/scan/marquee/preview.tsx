import { useLayoutEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import type { ScanCustomerViewReadSchema } from '../../../shared/contracts/scan-customer.ts';
import type { MarqueeExtras, PresetId, VStyle } from './content.ts';
import { MarqueeScreen, type MarqueeScreenProps } from './marquee-screen.tsx';
import { viewExtras, viewTitle } from './view-props.ts';

type CustomerView = z.output<typeof ScanCustomerViewReadSchema>;
type Tone = MarqueeScreenProps['tone'];

const W = 1280;
const H = 720;
/** Frozen, so a card never runs its idle dwell or pixel shift. */
const frozen = { setTimeout: () => 0, clearTimeout: () => undefined, now: () => Date.now() };

export interface MarqueePreviewProps {
  /** The view the screen would be sent (`customerSampleView` or the preview route's `view`). */
  view: CustomerView;
  /** `auto` draws `resolved`, the preset the screen picks for its viewport. */
  preset: PresetId | 'auto';
  resolved?: PresetId | undefined;
  /** Undefined and `v1` draw the plain look. */
  vstyle?: VStyle | undefined;
  /** The preview's scan step: Idle shows Ready, Scan shows Checking, Verdict shows the view. */
  step?: 'idle' | 'scan' | 'verdict' | undefined;
  /** What the org or draft sets: slot words, and the route keys when the plan has them. */
  look?: Pick<MarqueeExtras, 'words' | 'route' | 'deskRoute' | 'routeStyle'> | undefined;
  brandName?: string;
  timeZone?: string;
}

const toneOf = (view: CustomerView): Tone => {
  switch (view.screen) {
    case 'ready':
      return 'ready';
    case 'review':
      return 'review';
    case 'hold':
      return 'attention';
    case 'see_desk':
      return 'rejected';
    default:
      return view.direction === 'out' ? 'checkedOut' : 'accepted';
  }
};

/**
 * A pure renderer of the Marquee screen for one view: the real `MarqueeScreen` in a 1280x720 box
 * scaled to its container, with no clock, socket or sound. Gallery cards and the preview pane draw
 * it, so what the sheet shows is what the screen draws.
 */
export function MarqueePreview({
  view,
  preset,
  resolved,
  vstyle,
  step = 'verdict',
  look,
  brandName = 'Sample',
  timeZone = 'America/Los_Angeles',
}: MarqueePreviewProps) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.2);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setScale(el.clientWidth / W);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const tone: Tone = step === 'idle' ? 'ready' : step === 'scan' ? 'checking' : toneOf(view);
  const shows = step === 'verdict' && tone !== 'ready';
  const extras: MarqueeExtras = shows ? { ...look, ...viewExtras(view, timeZone) } : {};
  const title = shows ? viewTitle(view) : undefined;
  return (
    <div
      ref={box}
      className="relative w-full overflow-hidden"
      style={{ aspectRatio: `${W} / ${H}` }}
      data-marquee-preview={preset}
      data-step={step}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute left-0 top-0 origin-top-left"
        style={{
          width: W,
          height: H,
          transform: `scale(${scale})`,
          ['--u' as string]: `${H / 100}px`,
        }}
      >
        <MarqueeScreen
          replay={0}
          brandName={brandName}
          logoUrl={null}
          preset={preset === 'auto' ? (resolved ?? 'validator') : preset}
          clock={frozen}
          tone={tone}
          style={{ height: H }}
          {...(title ? { title } : {})}
          {...(shows && view.greet ? { eyebrow: view.greet } : {})}
          {...(shows && view.screen === 'review' && view.figure
            ? { draft: { label: view.band.headline, value: view.figure } }
            : {})}
          {...(vstyle && vstyle !== 'v1' ? { vstyle } : {})}
          {...extras}
        />
      </div>
    </div>
  );
}
