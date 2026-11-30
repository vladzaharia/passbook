import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRINT_IDS } from '../src/generated/print-designs.ts';
import { lostIds, readIds } from './check-print-ids.ts';
import type { PrintIds } from './gen-print-designs.ts';

const base: PrintIds = {
  designs: {
    'ticket-stub': { aliases: ['old-stub'], slots: ['code', 'title'] },
    'ticket-wide': { aliases: [], slots: ['code'] },
  },
  motifs: ['rosette'],
};

describe('check-print-ids', () => {
  it('reads the one-line table from a generated file', () => {
    const source = `const x = 1;\nexport const PRINT_IDS = ${JSON.stringify(base)};\n`;
    expect(readIds(source)).toEqual(base);
    expect(readIds('export const OTHER = 1;')).toBeNull();
  });

  it('reads the committed generated file', () => {
    const file = resolve(import.meta.dirname, '../src/generated/print-designs.ts');
    expect(readIds(readFileSync(file, 'utf8'))).toEqual(PRINT_IDS);
  });

  it('passes when nothing is removed or a removed id became an alias', () => {
    expect(lostIds(base, base)).toEqual([]);
    const renamed: PrintIds = {
      designs: {
        'ticket-stub': { aliases: ['old-stub'], slots: ['code', 'heading', 'title'] },
        'ticket-broad': { aliases: ['ticket-wide'], slots: ['code'] },
      },
      motifs: ['rosette', 'rosette-2'],
    };
    expect(lostIds(base, renamed)).toEqual([]);
  });

  it('fails a design, alias, slot or motif removed without an alias', () => {
    const current: PrintIds = {
      designs: { 'ticket-stub': { aliases: [], slots: ['code'] } },
      motifs: [],
    };
    expect(lostIds(base, current)).toEqual([
      'design old-stub (alias of ticket-stub)',
      'slot ticket-stub/title',
      'design ticket-wide',
      'motif rosette',
    ]);
  });
});
