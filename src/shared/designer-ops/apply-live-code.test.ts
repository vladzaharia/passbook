import { expect, it } from 'vitest';
import { liveCodeBox, liveCodeClashes } from '@/passkit/art/placement.ts';
import { LIVE_CODE_CLASH_COPY } from '@/shared/copy/live-code.ts';
import { applyOp } from '@/shared/designer-ops/apply.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import {
  liveCodeAnchorRefusal,
  liveCodePlacementOfDoc,
  setLiveCodeAnchor,
} from './apply-live-code.ts';

const doc = (liveCode?: Record<string, unknown>): DesignDoc => ({
  passJson: {},
  manifest: { scan: { actions: [], rolling: { interval: 60 } }, ...(liveCode ? { liveCode } : {}) },
  assets: [],
});

it('stores a clear anchor in manifest.liveCode and drops the block at the default', () => {
  const left = applyOp(doc(), { op: 'live-code', anchor: 'top-left' });
  expect(left.manifest.liveCode).toEqual({ anchor: 'top-left' });
  expect(liveCodePlacementOfDoc(left).anchor).toBe('top-left');
  const back = applyOp(left, { op: 'live-code', anchor: 'top-right' });
  expect(back.manifest.liveCode).toBeUndefined();
});

it('keeps the template inset and size when the anchor changes', () => {
  const next = setLiveCodeAnchor(doc({ size: 20, inset: { x: 24, y: 70 } }), 'top-left');
  expect(next.manifest.liveCode).toEqual({ size: 20, inset: { x: 24, y: 70 }, anchor: 'top-left' });
});

it('refuses an anchor the compositor refuses, with one sentence, and changes nothing', () => {
  const low = doc({ inset: { x: 20, y: 200 } });
  const placement = liveCodePlacementOfDoc(low);
  expect(liveCodeClashes({ ...placement, anchor: 'top-left' }).length).toBeGreaterThan(0);
  const why = liveCodeAnchorRefusal(low, 'top-left');
  expect(liveCodeClashes({ ...placement, anchor: 'top-left' })[0]).toBe('plate');
  expect(why).toBe(
    'The LiveCode lockup overlaps the title or barcode, so keep its bottom above 106 pt.',
  );
  expect(why).toBe(LIVE_CODE_CLASH_COPY.plate);
  expect(why?.split(/[.!?]\s/).length).toBe(1);
  expect(applyOp(low, { op: 'live-code', anchor: 'top-left' })).toBe(low);
  expect(liveCodeBox(placement).h).toBeGreaterThan(0);
});
