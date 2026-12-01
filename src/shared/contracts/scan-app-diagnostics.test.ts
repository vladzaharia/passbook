import { describe, expect, it } from 'vitest';
import { ScanAppDiagnosticsSchema } from './scan-app-diagnostics.ts';

const report = { id: 'c1', kind: 'crash', at: 1, appVersion: '1.0', os: 'ios 18', detail: '' };

describe('scan app diagnostics', () => {
  it('accepts 1 to 20 reports', () => {
    expect(ScanAppDiagnosticsSchema.safeParse({ reports: [report] }).success).toBe(true);
    expect(ScanAppDiagnosticsSchema.safeParse({ reports: Array(20).fill(report) }).success).toBe(
      true,
    );
    expect(ScanAppDiagnosticsSchema.safeParse({ reports: [] }).success).toBe(false);
    expect(ScanAppDiagnosticsSchema.safeParse({ reports: Array(21).fill(report) }).success).toBe(
      false,
    );
  });

  it('refuses unknown top-level fields, strips unknown report fields, bounds detail', () => {
    expect(ScanAppDiagnosticsSchema.safeParse({ reports: [report], x: 1 }).success).toBe(false);
    const out = ScanAppDiagnosticsSchema.parse({ reports: [{ ...report, stack: 's' }] });
    expect(out.reports[0]).not.toHaveProperty('stack');
    expect(
      ScanAppDiagnosticsSchema.safeParse({ reports: [{ ...report, detail: 'x'.repeat(201) }] })
        .success,
    ).toBe(false);
  });
});
