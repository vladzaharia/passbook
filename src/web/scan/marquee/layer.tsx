import { Brand, Copy } from './chrome.tsx';
import type { LayerContent } from './content.ts';
import { PRESETS } from './presets/index.ts';
import { ValidatorBody } from './validator.tsx';
import { slotOf } from './words.ts';

export type { LayerContent } from './content.ts';

/**
 * One full-display layer: brand header, the verdict body, and the frame. The live one carries the
 * announced `.cstage-copy`; a leaving one is hidden from assistive tech and has no live region.
 */
export function Layer({
  c,
  cls,
  live,
  over,
}: {
  c: LayerContent;
  cls: string;
  live: boolean;
  /** A leaving layer that sits on top of the new one while it fades. */
  over?: boolean;
}) {
  const slot = slotOf(c);
  const preset = c.preset ? PRESETS[c.preset] : undefined;
  return (
    <div
      className={`layer ${cls}${preset ? ` ${preset.cls}` : ''}`}
      data-tone={slot.tone || undefined}
      data-bg={slot.bg}
      data-slot={slot.kind}
      data-preset={preset ? c.preset : undefined}
      {...(over ? { 'data-under': '' } : {})}
      {...(live ? {} : { 'aria-hidden': true })}
    >
      {preset?.Layout ? (
        <preset.Layout c={c} live={live} />
      ) : (
        <>
          {preset && !preset.header ? null : <Brand c={c} />}
          <Copy live={live}>{preset ? <preset.Body c={c} /> : <ValidatorBody c={c} />}</Copy>
        </>
      )}
      {slot.frame ? (
        <>
          <i className="bloom" />
          <div className="fr" />
        </>
      ) : null}
    </div>
  );
}
