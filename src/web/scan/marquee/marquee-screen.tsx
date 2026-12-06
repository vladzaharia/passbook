import type { CustomerSub } from '../../../shared/copy/scan-customer.ts';
import { SCREEN, type ScreenTone } from '../result/screen-look.ts';
import { Layer } from './layer.tsx';
import type { MarqueeExtras } from './presets/types.ts';
import './shared.css';
import './type.css';
import './stage.css';
import './verdict.css';
import './motion.css';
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
  /** The greeting line under the verdict, for example "Hi, Sam". */
  eyebrow?: string | undefined;
  /** The one line under the greeting. */
  note?: string | undefined;
  /** A public card's only reason line: one of the allowed customer subs, never free text. */
  sub?: CustomerSub | undefined;
  style?: React.CSSProperties | undefined;
}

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
        />
      ) : null}
      <Layer
        key={`${content.tone}-${content.replay}`}
        c={content}
        cls={`tn-${handoff.kind}`}
        live
      />
    </main>
  );
}
