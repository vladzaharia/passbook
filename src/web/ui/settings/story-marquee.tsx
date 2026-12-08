// Story only: the real Marquee screen at thumbnail scale, one per preset and verdict state.
import { useLayoutEffect, useRef, useState } from 'react';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import type { PresetId } from '../../scan/marquee/content.ts';
import { MarqueeScreen } from '../../scan/marquee/marquee-screen.tsx';

const W = 1280;
const H = 720;
const frozen = { setTimeout: () => 0, clearTimeout: () => undefined, now: () => Date.now() };
const ROWS = [
  { label: 'Pass', value: 'Gold member' },
  { label: 'Valid until', value: 'Dec 31' },
];

const RECEIPT = { label: 'Paid', value: '$12.00', note: 'Balance $3.00' };

const PRESET_OF: Record<string, PresetId> = { auto: 'greeting' };

/** Tone names are the screen's own (see marquee-screen.tsx), not the settings kit's. */
type Tone = 'ready' | 'checking' | 'accepted' | 'checkedOut' | 'rejected' | 'attention' | 'review';
const STATE: Record<string, { tone: Tone; more?: object }> = {
  ready: { tone: 'ready' },
  in: { tone: 'accepted' },
  out: { tone: 'checkedOut' },
  value: {
    tone: 'accepted',
    more: { receipt: RECEIPT },
  },
  hold: { tone: 'attention', more: { hold: true } },
  desk: { tone: 'rejected' },
  review: { tone: 'review', more: { draft: { label: 'To pay', value: '$12.00' } } },
};

export function MarqueeThumb({
  id,
  outcome,
  step,
  state = 'in',
}: {
  id: string;
  outcome: string;
  /** The preview's scan step; absent on a gallery card, which shows the verdict. */
  step?: string;
  state?: string;
}) {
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
  const preset = PRESET_OF[id] ?? (id as PresetId);
  const refused = outcome === 'refused';
  const picked = STATE[state] ?? { tone: 'accepted' as Tone };
  const tone: Tone =
    step === 'idle' ? 'ready' : step === 'scan' ? 'checking' : refused ? 'rejected' : picked.tone;
  const shows = tone === 'accepted' || tone === 'checkedOut' || tone === 'review';
  return (
    <div
      ref={box}
      className="relative w-full overflow-hidden"
      style={{ aspectRatio: `${W} / ${H}` }}
      data-marquee-thumb={id}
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
          brandName="Spring Gala"
          logoUrl={null}
          preset={preset}
          clock={frozen}
          tone={tone}
          style={{ height: H }}
          {...(!shows
            ? step
              ? {}
              : picked.more
            : {
                eyebrow: CUSTOMER_COPY.greet.replace('{name}', 'Priya'),
                note: 'Good until 10 PM',
                rows: ROWS,
                ...(step ? picked.more : {}),
                ...(id === 'receipt' ? { receipt: RECEIPT } : {}),
              })}
        />
      </div>
    </div>
  );
}
