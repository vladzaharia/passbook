import {
  DEFAULT_LIVE_CODE_PLACEMENT,
  LIVE_CODE_ANCHORS,
  type LiveCodeAnchor,
  type LiveCodeClash,
  type LiveCodePlacement,
  liveCodeClashes,
  liveCodePlacementSchema,
} from '@/passkit/art/placement.ts';
import { LIVE_CODE_CLASH_COPY } from '@/shared/copy/live-code.ts';
import { copy } from '@/shared/designer-ops/apply-pass.ts';
import { type DesignDoc, isRecord } from '@/shared/designer-ops/doc.ts';

const isAnchor = (v: unknown): v is LiveCodeAnchor =>
  (LIVE_CODE_ANCHORS as readonly unknown[]).includes(v);

/** The template's lockup placement, defaults filled; the default when the block is absent or unreadable. */
export function liveCodePlacementOfDoc(doc: DesignDoc): LiveCodePlacement {
  const parsed = liveCodePlacementSchema.safeParse(doc.manifest.liveCode ?? {});
  return parsed.success ? parsed.data : DEFAULT_LIVE_CODE_PLACEMENT;
}

/** The one-sentence refusal for `placement`, or null when the compositor accepts it. */
export function liveCodeRefusal(placement: LiveCodePlacement): string | null {
  const clash: LiveCodeClash | undefined = liveCodeClashes(placement)[0];
  return clash ? LIVE_CODE_CLASH_COPY[clash] : null;
}

/** The refusal for moving the lockup to `anchor`, keeping the template's inset and size. */
export function liveCodeAnchorRefusal(doc: DesignDoc, anchor: LiveCodeAnchor): string | null {
  return liveCodeRefusal({ ...liveCodePlacementOfDoc(doc), anchor });
}

/**
 * Sets the lockup's anchor in `manifest.liveCode`. The default anchor removes the block when it holds
 * nothing else. An anchor the compositor refuses leaves the template as it was.
 */
export function setLiveCodeAnchor(doc: DesignDoc, anchor: LiveCodeAnchor): DesignDoc {
  if (!isAnchor(anchor) || liveCodeAnchorRefusal(doc, anchor) !== null) return doc;
  const block = isRecord(doc.manifest.liveCode) ? doc.manifest.liveCode : {};
  if ((block.anchor ?? DEFAULT_LIVE_CODE_PLACEMENT.anchor) === anchor) return doc;
  const next = copy(doc);
  const { anchor: _drop, ...rest } = block;
  if (anchor === DEFAULT_LIVE_CODE_PLACEMENT.anchor && Object.keys(rest).length === 0)
    delete next.manifest.liveCode;
  else next.manifest.liveCode = { ...rest, anchor };
  return next;
}
