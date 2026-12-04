import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RAW_WRITE_ALLOWLIST } from './authority-scope-allowlists.ts';
import { OPAQUE_ALLOWLIST } from './authority-scope-opaque-allowlist.ts';
import { computePins, pinsStale } from './gen-authority-pins.ts';

describe('computePins', () => {
  it('covers only files with a hand-written entry, and never adds one', () => {
    const extra = 'src/worker/modules/x/repo.ts';
    const text = 'run(db, "UPDATE sessions SET revoked_at = ? WHERE id_hash = ?")';
    const pins = computePins(new Map([[extra, text]]));
    expect(Object.keys(pins.writes).sort()).toEqual(Object.keys(RAW_WRITE_ALLOWLIST).sort());
    expect(Object.keys(pins.opaque).sort()).toEqual(Object.keys(OPAQUE_ALLOWLIST).sort());
    expect(extra in pins.writes).toBe(false);
  });

  it('writes sorted keys with a trailing newline', () => {
    const text = readFileSync(
      new URL('authority-scope-pins.generated.json', import.meta.url),
      'utf8',
    );
    expect(text.endsWith('}\n')).toBe(true);
    const keys = Object.keys((JSON.parse(text) as { writes: object }).writes);
    expect(keys).toEqual([...keys].sort());
  });
});

describe('pinsStale', () => {
  const text = (writes: Record<string, string[]>) =>
    `${JSON.stringify({ writes, opaque: {} }, null, 2)}\n`;
  const next = text({ a: ['t:1'], b: ['t:2'] });
  it('is false only when the text is equal', () => {
    expect(pinsStale(next, next)).toBe(false);
    expect(pinsStale('', next)).toBe(true);
    expect(pinsStale(text({ a: ['t:1'] }), next)).toBe(true);
    expect(pinsStale(text({ a: ['t:1'], b: ['t:2'], c: [] }), next)).toBe(true);
    expect(pinsStale(text({ a: ['t:1'], b: ['t:3'] }), next)).toBe(true);
  });
});
