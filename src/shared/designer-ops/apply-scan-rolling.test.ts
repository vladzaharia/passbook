import { expect, it } from 'vitest';
import { applyOp } from '@/shared/designer-ops/apply.ts';
import type { DesignDoc } from '@/shared/designer-ops/doc.ts';
import { DEFAULT_SCAN_ACTION } from '@/shared/scan-defaults.ts';
import { rollingInterval } from './apply-scan-rolling.ts';

const doc = (manifest: DesignDoc['manifest'] = {}): DesignDoc => ({
  passJson: {},
  manifest,
  assets: [],
});

it('sets the interval and starts a new scan block with the standard check-in', () => {
  const next = applyOp(doc(), { op: 'scan-rolling', interval: 300 });
  expect(next.manifest.scan).toEqual({
    actions: [DEFAULT_SCAN_ACTION],
    rolling: { interval: 300 },
  });
  expect(rollingInterval(next.manifest)).toBe(300);
});

it('keeps the existing scan block and changes only the interval', () => {
  const start = doc({
    scan: { actions: [], lookup: { input: 'name' }, rolling: { interval: 60 } },
  });
  const next = applyOp(start, { op: 'scan-rolling', interval: 1800 });
  expect(next.manifest.scan).toEqual({
    actions: [],
    lookup: { input: 'name' },
    rolling: { interval: 1800 },
  });
  expect(start.manifest.scan).toMatchObject({ rolling: { interval: 60 } });
});

it('removes rolling and leaves a doc without it unchanged', () => {
  const on = doc({ scan: { actions: [], rolling: { interval: 600 } } });
  const off = applyOp(on, { op: 'scan-rolling', interval: null });
  expect(off.manifest.scan).toEqual({ actions: [] });
  expect(rollingInterval(off.manifest)).toBeNull();
  const plain = doc();
  expect(applyOp(plain, { op: 'scan-rolling', interval: null })).toBe(plain);
});

it('reads an unknown interval as off', () => {
  expect(rollingInterval({ scan: { rolling: { interval: 120 } } })).toBeNull();
});
