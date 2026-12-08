import { LiveCodeCueView } from '../ui/livecode-cue-view.tsx';
import './livecode-dock.css';

/**
 * The LiveCode pill on a verified entry: the scanner's own pill (round animated mark, unfolds to the
 * wordmark and status), docked along the bottom of the layer, or as the last row inside Frame's sheet (`inline`). The customer view says only whether
 * LiveCode verified, so verified is the one status drawn. The verdict never waits for it.
 */
export function LiveCodeDock({ inline = false }: { inline?: boolean }) {
  return (
    <div className="mq-lcdock" data-inline={inline ? '' : undefined} data-testid="marquee-livecode">
      <LiveCodeCueView status="verified" admit={false} />
    </div>
  );
}
