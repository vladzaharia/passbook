import type { CustomerSub } from '../../../shared/copy/scan-customer.ts';
import { SCREEN, type ScreenTone } from '../result/screen-look.ts';
import { Layer, type LayerContent } from './layer.tsx';
import { PRESETS } from './presets/registry.ts';
import './shared.css';
import './type.css';
import './stage.css';
import './verdict.css';
import './motion.css';
import { useHandoff } from './use-handoff.ts';

/**
 * A Screen's props. There is no `actions`, `onLetIn` or `onCancel`: a Screen never acts. Chrome has the
 * org mark and name, never an avatar.
 */
export interface MarqueeScreenProps {
  tone: ScreenTone;
  replay: number;
  brandName: string;
  logoUrl: string | null;
  title?: string | undefined;
  /** An amount under review: the words and the figure, which rolls when it changes. */
  draft?: { label: string; value: string } | undefined;
  /** The draft is fading out: it was cancelled. */
  leaving?: boolean | undefined;
  /** The greeting line under the verdict, for example "Hi, Sam". */
  eyebrow?: string | undefined;
  /** The one line under the greeting. */
  note?: string | undefined;
  /** A public card's only reason line: one of the allowed customer subs, never free text. */
  sub?: CustomerSub | undefined;
  preset?: string | undefined;
  rows?: LayerContent['rows'];
  poster?: LayerContent['poster'];
  clock?: string | undefined;
  style?: React.CSSProperties | undefined;
}

const presetOf = (c: LayerContent) => (c.preset ? PRESETS[c.preset] : undefined);

/**
 * The Customer screen: P1 Validator. The verdict word and glyph paint on the first frame; the frame and
 * wash move around them. Held and refused cards are anonymous: the person and the reason never reach a
 * public wall.
 */
export function MarqueeScreen({ style, ...content }: MarqueeScreenProps) {
  const handoff = useHandoff(content);
  const look = SCREEN[content.tone];
  return (
    <main
      className="cstage mq"
      data-testid="duo-customer-display"
      data-status={content.tone}
      data-signal={look.signal}
      style={style}
    >
      {handoff.old ? (
        <Layer
          key="old"
          c={handoff.old}
          cls={`to-${handoff.kind}`}
          live={false}
          over={handoff.under}
          Preset={presetOf(handoff.old)}
        />
      ) : null}
      <Layer
        key={`${content.tone}-${content.replay}`}
        c={content}
        cls={`tn-${handoff.kind}`}
        live
        Preset={presetOf(content)}
      />
    </main>
  );
}
