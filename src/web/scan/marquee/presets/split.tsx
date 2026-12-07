import { CustomerBuddy } from '../../live/customer-buddy.tsx';
import { Brand, Copy } from '../chrome.tsx';
import { ValidatorBody } from '../validator.tsx';
import { slotOf } from '../words.ts';
import { DetailRows, IdleBody, PosterPane } from './parts.tsx';
import './split.css';
import type { PresetDef } from './types.ts';

/**
 * P2 Split: the verdict column on the wash and a content card beside it (below it on a tall screen).
 * An accepted entry with details shows them on the card; every other state keeps the poster.
 */
export const split: PresetDef = {
  cls: 'p2',
  header: true,
  Body: ValidatorBody,
  Layout: ({ c, live }) => {
    const kind = slotOf(c).kind;
    const showRows = kind === 'in' && c.rows && c.rows.length > 0;
    return (
      <>
        <Brand c={c} />
        <div className="sp-card">
          {showRows && c.rows ? <DetailRows rows={c.rows} /> : <PosterPane art={c.poster} />}
        </div>
        <Copy live={live} className="sp-v">
          {kind === 'idle' ? (
            <IdleBody
              c={c}
              buddy={
                <div aria-hidden="true" className="cstage-buddy">
                  <CustomerBuddy className="cstage-buddy-art" status="ready" replay={c.replay} />
                </div>
              }
            />
          ) : (
            <ValidatorBody c={c} />
          )}
        </Copy>
      </>
    );
  },
};
