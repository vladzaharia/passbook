/** The Test watermark (01 4.2): "TEST · NOT VALID" in outline, three times across a face at -24 degrees. */
import { PAPER_COPY } from '../../shared/copy/print.ts';
import type { Rect } from './box.ts';
import { fontRuns, textWidth } from './measure.ts';
import { INK } from './palette.ts';
import type { SceneItem } from './scene.ts';

const GREY = '#787E8C';
const SIZE = 15.5222;
const SPACING = 0.12;
const TILT = 24;
const TOPS = [0.2, 0.52, 0.84];
const OUTLINE = 0.35;
/** Share of the face's width the tilted line may take. */
const SPAN = 0.9;

/**
 * The door code tile draws above it (`Drawn.top`), so the code stays on a white tile and scans on a
 * test scanner. In mono it is ink, as a grey would print as a dot screen (02 1.7). Smaller faces get a smaller mark so the line stays inside them.
 */
export function testWatermark(page: Rect, mono = false): SceneItem[] {
  const colour = mono ? INK : GREY;
  const { runs } = fontRuns('bold', PAPER_COPY.testMark);
  const unit = textWidth(runs, 1, SPACING);
  const size = Math.min(SIZE, (SPAN * page.w) / (unit * Math.cos((TILT * Math.PI) / 180)));
  const width = textWidth(runs, size, SPACING * size);
  const lines = TOPS.map(
    (t): SceneItem => ({
      type: 'group',
      x: page.x + page.w / 2,
      y: page.y + t * page.h + (1.3 * size) / 2,
      rotate: -TILT,
      items: [
        {
          type: 'text',
          x: -width / 2,
          baseline: 0.35 * size,
          width,
          size,
          color: colour,
          letterSpacing: SPACING * size,
          outline: { width: OUTLINE, color: colour },
          runs,
        },
      ],
    }),
  );
  return [{ type: 'clip', ...page, items: lines }];
}
