import { Body, Brand, Copy, type PresetComponent } from '../layer.tsx';
import { SLOT } from '../slots.ts';
import { DetailRows, PosterPane } from './parts.tsx';
import './split.css';

/**
 * P2 Split: the verdict column on the wash and a content card beside it (below it on a tall screen).
 * An accepted entry with details shows them on the card; every other state keeps the poster.
 */
export const Split: PresetComponent = ({ c, live }) => {
  const showRows = SLOT[c.tone].kind === 'in' && c.rows && c.rows.length > 0;
  return (
    <>
      <Brand c={c} />
      <div className="sp-card">
        {showRows && c.rows ? <DetailRows rows={c.rows} /> : <PosterPane art={c.poster} />}
      </div>
      <Copy live={live} className="sp-v">
        <Body c={c} />
      </Copy>
    </>
  );
};
