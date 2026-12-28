import { expect, it } from 'vitest';
import { scanOf } from '../../../shared/scan-defaults.ts';
import { plainRecordScan } from './record-template.ts';

it('keeps time windows and blocking flags out of compact records', () => {
  const daily = scanOf({
    scan: {
      actions: [{ id: 'entry', label: 'Check in', kind: 'check_in', repeat: 'daily' }],
    },
  });
  const flag = { input: 'status', label: 'Check status' };
  expect(plainRecordScan(daily)).toBe(true);
  expect(plainRecordScan({ ...daily, flags: [flag] })).toBe(true);
  expect(plainRecordScan({ ...daily, flags: [{ ...flag, stop: true }] })).toBe(false);
  expect(plainRecordScan({ ...daily, window: { until: 'expires' } })).toBe(false);
});
