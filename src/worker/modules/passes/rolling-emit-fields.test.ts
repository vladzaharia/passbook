import { describe, expect, it } from 'vitest';
import { PASS_STYLES } from '../../../passkit/types.ts';
import { LIVE_CODE_FIELD_KEY, withRollingCode } from './rolling-emit.ts';

const GOLDENS = import.meta.glob('../../../passkit/template/__snapshots__/*.golden', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;
const SCAN = 'SCANXYZ';
const emit = { code: 'ROLL', step: 1, startedAt: 0, scanCode: SCAN };
const live = (json: Record<string, unknown>) =>
  PASS_STYLES.flatMap((s) => {
    const style = json[s] as Record<string, { key: string }[]> | undefined;
    return style ? [style.backFields, style.additionalInfoFields].flat() : [];
  }).filter((f) => f?.key === LIVE_CODE_FIELD_KEY);

describe('LiveCode fields and altText on a rolling pass', () => {
  const files = Object.keys(GOLDENS).filter((f) => (GOLDENS[f] ?? '').includes('"barcodes"'));
  it('has goldens', () => expect(files.length).toBeGreaterThan(10));

  it.each(files)('%s keeps the human number as altText and carries the fields', (file) => {
    const json = JSON.parse(GOLDENS[file] ?? '') as Record<string, unknown>;
    const barcodes = json.barcodes as { message: string; altText?: string }[];
    const numbers = barcodes.map((b) => b.altText);
    for (const b of barcodes) b.message = SCAN;
    withRollingCode(json, emit);
    expect((json.barcodes as { altText?: string }[]).map((b) => b.altText)).toEqual(numbers);
    expect(JSON.stringify(json)).not.toContain(SCAN);
    const fields = live(json) as { label?: string }[];
    expect(fields.length).toBeGreaterThan(0);
    for (const f of fields) expect(f.label).toBe('LiveCode');
  });

  it('strips a glyph lead-in so altText is the number alone', () => {
    const json: Record<string, unknown> = {
      barcodes: [{ message: SCAN, altText: '↻ LiveCode · E-1042' }],
      generic: { primaryFields: [] },
    };
    withRollingCode(json, emit);
    expect((json.barcodes as { altText: string }[])[0]?.altText).toBe('E-1042');
  });

  it('adds neither field to a removed pass, and does not touch a pass that never rolled', () => {
    const removed: Record<string, unknown> = { voided: true, generic: {} };
    withRollingCode(removed, emit);
    expect(live(removed)).toEqual([]);
    const plain = { barcodes: [{ message: 'X', altText: 'E-1' }], generic: { backFields: [] } };
    expect(live(plain)).toEqual([]);
  });
});
