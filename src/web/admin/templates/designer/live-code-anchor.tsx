import { useId, useState } from 'react';
import { type LiveCodeAnchor as Anchor, LIVE_CODE_ANCHORS } from '@/passkit/art/placement.ts';
import { LIVE_CODE_PLACEMENT_COPY } from '@/shared/copy/live-code.ts';
import {
  liveCodeAnchorRefusal,
  liveCodePlacementOfDoc,
} from '@/shared/designer-ops/apply-live-code.ts';
import { hasPoster } from '@/shared/designer-ops/apply-pass.ts';
import { hasRolling } from '@/shared/designer-ops/apply-scan-rolling.ts';
import { Callout, SegmentedControl } from '@/web/ui/index.ts';
import { useDesigner } from './context.tsx';

/** Where the LiveCode lockup sits on a poster pass's art; a refused anchor says why and changes nothing. */
export function LiveCodeAnchorPicker() {
  const { doc, edit, readOnly } = useDesigner();
  const [refusal, setRefusal] = useState<string | null>(null);
  const errorId = useId();
  if (!hasRolling(doc.manifest) || !hasPoster(doc.passJson)) return null;
  const anchor = liveCodePlacementOfDoc(doc).anchor;
  const pick = (next: Anchor) => {
    const why = liveCodeAnchorRefusal(doc, next);
    setRefusal(why);
    if (!why) edit({ op: 'live-code', anchor: next });
  };
  return (
    <div className="grid gap-2" data-field="live-code-anchor">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <span className="text-sm font-medium text-fg-strong" aria-hidden>
          {LIVE_CODE_PLACEMENT_COPY.title}
        </span>
        <SegmentedControl
          label={LIVE_CODE_PLACEMENT_COPY.title}
          options={LIVE_CODE_ANCHORS.map((value) => ({
            value,
            label: LIVE_CODE_PLACEMENT_COPY.anchors[value],
            disabled: readOnly,
          }))}
          value={anchor}
          onValueChange={pick}
          aria-describedby={refusal ? errorId : undefined}
        />
      </div>
      {refusal ? (
        <div id={errorId}>
          <Callout tone="danger">{refusal}</Callout>
        </div>
      ) : null}
    </div>
  );
}
