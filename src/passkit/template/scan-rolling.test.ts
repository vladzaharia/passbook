import { describe, expect, it } from 'vitest';
import { periodFor } from '../../shared/rolling-code.ts';
import type { TemplateManifest } from '../types.ts';
import { loadBaked } from './baked-fixtures.ts';
import { validateManifest } from './manifest.ts';
import { scanIssues, scanManifestIssues } from './scan.ts';
import { rollingOf } from './scan-rolling.ts';

const CODE = { to: { barcode: 0, prop: 'message' }, value: '{{pass.scanCode}}' };
const make = (scan: unknown, bindings: unknown[] = [CODE]): TemplateManifest =>
  ({
    schema: 1,
    name: 'T',
    inputs: { type: 'object', properties: { name: { type: 'string' } } },
    sample: {},
    bindings,
    display: { title: '{{name}}' },
    scan,
  }) as unknown as TemplateManifest;
const actions = [{ id: 'check_in', label: 'Check in', kind: 'check_in' }];
const codes = (m: TemplateManifest) => scanIssues(m).map((i) => `${i.severity}:${i.code}`);
const rolling = (r: unknown, bindings?: unknown[]) => make({ actions, rolling: r }, bindings);

describe('scan.rolling static code', () => {
  const at = (to: object) => ({ to, value: '{{pass.scanCode}}' });
  it.each([
    ['a field', { field: 'secondary', key: 'c', prop: 'value' }],
    ['altText', { barcode: 0, prop: 'altText' }],
    ['nfc', { path: '/nfc/message' }],
    ['userInfo', { path: '/userInfo/code' }],
  ])('refuses the scan code in %s', (_, to) => {
    expect(codes(rolling({ interval: 300 }, [CODE, at(to)]))).toEqual([
      'error:SCAN_ROLLING_STATIC_BOUND',
    ]);
  });

  it('allows the scan code only in the barcode message', () => {
    expect(codes(rolling({ interval: 300 }))).toEqual([]);
  });
});

describe('scan.rolling', () => {
  it.each([60, 300, 600, 1800])('accepts %i seconds', (interval) => {
    const m = rolling({ interval });
    expect(codes(m)).toEqual([]);
    expect(rollingOf(m)).toEqual({ interval });
  });

  it.each([0, 30, 59, 120, 900, 3600, -300, 300.5, '300', null, Number.NaN])(
    'refuses interval %j',
    (interval) => {
      expect(codes(rolling({ interval }))).toEqual(['error:SCAN_ROLLING_INTERVAL']);
      expect(rollingOf(rolling({ interval }))).toBeUndefined();
    },
  );

  it('refuses a missing interval', () => {
    expect(codes(rolling({}))).toEqual(['error:SCAN_ROLLING_INTERVAL']);
  });

  it('refuses a non-object and unknown keys', () => {
    expect(codes(rolling(300))).toEqual(['error:SCAN_ROLLING']);
    expect(codes(rolling({ interval: 300, channel: 'A' }))).toEqual(['error:SCAN_ROLLING']);
  });

  it('refuses a template with no scan code barcode', () => {
    expect(codes(rolling({ interval: 300 }, []))).toEqual(['error:SCAN_ROLLING_BARCODE']);
    const other = [{ to: { barcode: 0, prop: 'message' }, value: '{{name}}' }];
    expect(codes(rolling({ interval: 300 }, other))).toEqual(['error:SCAN_ROLLING_BARCODE']);
    const altText = [{ to: { barcode: 0, prop: 'altText' }, value: '{{pass.scanCode}}' }];
    expect(codes(rolling({ interval: 300 }, altText))).toEqual([
      'error:SCAN_ROLLING_BARCODE',
      'error:SCAN_ROLLING_STATIC_BOUND',
    ]);
  });

  it('refuses a conditional, composite or second-barcode binding', () => {
    const m = (b: unknown) => codes(rolling({ interval: 300 }, [b]));
    const refused = ['error:SCAN_ROLLING_BARCODE'];
    expect(m({ ...CODE, when: { input: 'name', empty: false } })).toEqual(refused);
    expect(m({ ...CODE, value: 'ID {{name}} {{pass.scanCode}}' })).toEqual(refused);
    expect(m({ to: { barcode: 1, prop: 'message' }, value: '{{pass.scanCode}}' })).toEqual(refused);
  });

  it('runs through validateManifest', () => {
    const ok = validateManifest(rolling({ interval: 300 })).map((i) => i.code);
    expect(ok).not.toContain('SCAN_ROLLING_INTERVAL');
    expect(ok).not.toContain('SCAN_ROLLING_BARCODE');
    const bad = validateManifest(rolling({ interval: 45 }, [])).map((i) => i.code);
    expect(bad).toContain('SCAN_ROLLING_INTERVAL');
    expect(bad).toContain('SCAN_ROLLING_BARCODE');
  });

  it('runs on a baked template', async () => {
    const { template } = await loadBaked('starter-staff-badge', { strips: false });
    const withRolling = (bindings = template.manifest.bindings) =>
      ({
        ...template.manifest,
        bindings,
        scan: { ...template.manifest.scan, rolling: { interval: 300 } },
      }) as TemplateManifest;
    const opts = { passJson: template.passJson };
    expect(scanManifestIssues(withRolling(), opts)).toEqual([]);
    expect(rollingOf(withRolling())).toEqual({ interval: 300 });
    const stripped = withRolling([]);
    expect(scanManifestIssues(stripped, opts).map((i) => i.code)).toContain('SCAN_ROLLING_BARCODE');
  });

  it('accepts every allowed interval, and Apple refreshes at max(interval, 1800) instead of refusing', () => {
    for (const interval of [60, 300, 600, 1800]) {
      expect(codes(rolling({ interval }))).toEqual([]);
      expect(periodFor('A', interval)).toBe(Math.max(interval, 1800));
      expect(periodFor('A', interval)).toBe(1800);
      expect(periodFor('G', interval)).toBe(interval);
    }
  });

  it('leaves a template without the setting unchanged', () => {
    const m = make({ actions });
    expect(codes(m)).toEqual([]);
    expect(rollingOf(m)).toBeUndefined();
    expect(rollingOf(make(undefined))).toBeUndefined();
    expect(scanManifestIssues(make({ actions }))).toEqual([]);
  });
});
