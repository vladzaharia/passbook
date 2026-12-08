import { describe, expect, it } from 'vitest';
import { CheckInPolicySchema } from './contracts/check-in.ts';
import { ScannerSettingsSchema } from './contracts/scan.ts';
import golden from './golden/scan-setup-presets-planner.json';
import { scanSettingsGroups } from './scan-settings-groups.ts';

const groups = scanSettingsGroups('scanner');

const stored = (found: Record<string, unknown>[], v: unknown): Record<string, unknown>[] => {
  if (Array.isArray(v)) for (const x of v) stored(found, x);
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (k === 'settings' && x && typeof x === 'object') found.push(x as Record<string, unknown>);
      stored(found, x);
    }
  }
  return found;
};
const at = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

describe('group schemas against stored settings', () => {
  const rows = stored([], golden);

  it('finds stored settings in the golden file', () => {
    expect(rows.length).toBeGreaterThan(3);
  });

  it('parses every stored path with its group schema', () => {
    let parsed = 0;
    for (const row of rows)
      for (const g of groups) {
        const paths = g.paths.filter((p) => !p.startsWith('scan.'));
        if (paths.length === 0) continue;
        const value =
          paths.length === 1
            ? at(row, paths[0] ?? '')
            : Object.fromEntries(
                paths
                  .map((p) => [p.split('.').pop(), at(row, p)] as const)
                  .filter(([, v]) => v !== undefined),
              );
        if (value === undefined || (paths.length > 1 && Object.keys(value as object).length === 0))
          continue;
        parsed++;
        expect(g.schema.safeParse(value).success, `${g.key} ${JSON.stringify(value)}`).toBe(true);
      }
    expect(parsed).toBeGreaterThan(10);
  });
});

describe('every stored field has exactly one group', () => {
  const ownersOf = (path: string) => groups.filter((g) => g.paths.includes(path)).map((g) => g.key);

  it('maps each ScannerSettingsSchema field, except the guest block', () => {
    const paths = Object.keys(ScannerSettingsSchema.shape).flatMap((key) => {
      // The Inputs group comes with its registry keys (I2) and its Console switches (I5).
      if (key === 'inputs') return [];
      if (key === 'checkIn')
        return Object.keys(CheckInPolicySchema.shape).map((l) => `checkIn.${l}`);
      if (key === 'display') return ['display.arrangement'];
      return [key];
    });
    for (const path of paths) expect(ownersOf(path), path).toHaveLength(1);
  });
});
