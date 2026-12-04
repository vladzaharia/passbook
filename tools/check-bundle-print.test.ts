import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  checkBundle,
  DEV_FORBIDDEN,
  FORBIDDEN,
  MARKETING_FORBIDDEN,
  PRINT_DESIGN_BUDGET_BYTES,
  PRINT_DESIGN_MARKER,
  PRINT_DESIGNS_MARKER,
  PRINT_ENGINE_BUDGET_BYTES,
  printRegistryAssets,
  SCAN_FORBIDDEN,
  toolPrintRegistry,
} from './check-bundle.ts';

function noise(length: number): string {
  let seed = 1;
  return Array.from({ length }, () => {
    seed = (seed * 48271) % 2147483647;
    return String.fromCharCode(33 + (seed % 90));
  }).join('');
}

const html = '<script type="module" src="/assets/index.js"></script>';

describe('check-bundle: print registry', () => {
  it('is the marker the generated registry carries', () => {
    const generated = readFileSync(
      resolve(import.meta.dirname, '../src/generated/print-designs.ts'),
      'utf8',
    );
    expect(generated).toContain(`marker: '${PRINT_DESIGNS_MARKER}'`);
  });

  it('keeps the registry out of the console, scanner, portal and marketing entries', () => {
    for (const list of [FORBIDDEN, SCAN_FORBIDDEN, DEV_FORBIDDEN, MARKETING_FORBIDDEN])
      expect(list).toContain(PRINT_DESIGNS_MARKER);
    const files: Record<string, string> = {
      '/assets/index.js': `{marker:"${PRINT_DESIGNS_MARKER}"}`,
    };
    expect(checkBundle((u) => files[u] ?? '', html, 0, SCAN_FORBIDDEN).errors).toEqual([
      `/assets/index.js contains ${PRINT_DESIGNS_MARKER}`,
    ]);
  });

  it('sums the engine chunks against the budget, and passes when none carries it', () => {
    const files: Record<string, string> = {
      '/assets/print-a.js': `${PRINT_DESIGNS_MARKER} small`,
      '/assets/other.js': 'nothing',
      '/assets/print-a.css': PRINT_DESIGNS_MARKER,
    };
    const all = Object.keys(files);
    const ok = printRegistryAssets((u) => files[u] ?? '', all);
    expect(ok.files).toEqual(['/assets/print-a.js']);
    expect(ok.errors).toEqual([]);
    expect(printRegistryAssets((u) => files[u] ?? '', ['/assets/other.js'])).toEqual({
      files: [],
      designs: {},
      total: 0,
      errors: [],
    });
    files['/assets/print-b.js'] = `${PRINT_DESIGNS_MARKER}${noise(PRINT_ENGINE_BUDGET_BYTES * 2)}`;
    expect(printRegistryAssets((u) => files[u] ?? '', Object.keys(files)).errors[0]).toContain(
      `exceeds budget ${PRINT_ENGINE_BUDGET_BYTES} B`,
    );
  });

  it('budgets each design chunk alone', () => {
    const files: Record<string, string> = {
      '/assets/ledger.js': `${PRINT_DESIGN_MARKER}ledger small`,
      '/assets/rail.js': `${PRINT_DESIGN_MARKER}rail${noise(PRINT_DESIGN_BUDGET_BYTES * 2)}`,
    };
    const out = printRegistryAssets((u) => files[u] ?? '', Object.keys(files));
    expect(Object.keys(out.designs)).toEqual(['ledger', 'rail']);
    expect(out.errors).toHaveLength(1);
    expect(out.errors[0]).toMatch(/print design rail gzip \d+ B exceeds budget 5000 B/);
  });

  it('fails a design inside the engine chunk or an entry', () => {
    const files: Record<string, string> = {
      '/assets/engine.js': `${PRINT_DESIGNS_MARKER} ${PRINT_DESIGN_MARKER}ledger`,
    };
    expect(printRegistryAssets((u) => files[u] ?? '', Object.keys(files)).errors).toEqual([
      '/assets/engine.js carries print design ledger and the engine',
    ]);
    expect(FORBIDDEN).toContain(PRINT_DESIGN_MARKER);
    const entry: Record<string, string> = { '/assets/index.js': `${PRINT_DESIGN_MARKER}ledger` };
    expect(checkBundle((u) => entry[u] ?? '', html, 0, FORBIDDEN).errors).toEqual([
      `/assets/index.js contains ${PRINT_DESIGN_MARKER}`,
    ]);
  });

  it('flags a tool route chunk that carries the registry', () => {
    const files: Record<string, string> = {
      '/assets/designer.js': 'nothing',
      '/assets/scene.js': `{marker:"${PRINT_DESIGNS_MARKER}"}`,
    };
    const read = (u: string) => files[u] ?? '';
    expect(toolPrintRegistry(read, ['/assets/designer.js'])).toEqual([]);
    expect(toolPrintRegistry(read, Object.keys(files))).toEqual([
      '/assets/scene.js carries the print registry',
    ]);
  });
});
