import { QUAD_COPY } from '../../shared/copy/quad.ts';
import { QuadCodeText } from '../ui/quad-code-text.tsx';

/** The pass's typed code on the holder's page; rolling shows the code of this moment. */
export function HolderQuad({ code, live = false }: { code: string; live?: boolean }) {
  return (
    <section className="wl-quad-card" aria-label={QUAD_COPY.label}>
      <p className="wl-quad-card-label">{QUAD_COPY.label}</p>
      <QuadCodeText code={code} tone="two-tone" />
      {live ? <p className="wl-quad-card-hint">{QUAD_COPY.liveHint}</p> : null}
    </section>
  );
}
