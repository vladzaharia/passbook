import { SCAN_VERDICT_COPY } from '../../../shared/copy/scan-verdict.ts';
import { VerdictGlyph } from './verdict-glyph.tsx';
import './result.css';
import './result-fit.css';
import './checking-card.css';

/** The read is out and the verdict is not back: the band and glyph in a neutral tone. */
export function CheckingCard({ size = 'stage' }: { size?: 'inline' | 'stage' }) {
  return (
    <section
      className="scan-result"
      data-kind="checking"
      data-phase="checking"
      data-testid="scan-result"
      data-size={size}
      aria-busy
      aria-labelledby="scan-result-heading"
    >
      <div
        className="scan-verdict-head"
        data-layout="row"
        data-testid="scan-verdict"
        data-kind="checking"
        data-phase="checking"
      >
        <div className="scan-glyph-row">
          <VerdictGlyph kind="checking" />
        </div>
        <div className="scan-verdict-text">
          <h1 id="scan-result-heading" tabIndex={-1}>
            {SCAN_VERDICT_COPY.checking}
          </h1>
        </div>
      </div>
    </section>
  );
}
