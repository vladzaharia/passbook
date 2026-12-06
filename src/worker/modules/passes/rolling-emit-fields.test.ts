import { describe, expect, it } from 'vitest';
import { PASS_STYLES, type PassJson } from '../../../passkit/types.ts';
import { validatePass } from '../../../passkit/validate.ts';
import { LIVE_CODE_FIELD_KEY, LIVE_CODE_INFO_KEY } from '../../../shared/live-code-fields.ts';
import { isPosterEventOnEveryTarget } from '../../../shared/pass-view/layout.ts';
import { withRollingCode } from './rolling-emit.ts';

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
  }).filter((f) => f?.key === LIVE_CODE_FIELD_KEY || f?.key === LIVE_CODE_INFO_KEY);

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
    // once per style: poster layouts carry the info key, every other style the back key
    for (const s of PASS_STYLES) {
      const d = json[s] as Record<string, { key: string }[]> | undefined;
      if (!d) continue;
      const keys = [d.backFields, d.additionalInfoFields]
        .flat()
        .map((f) => f?.key)
        .filter((k) => k === LIVE_CODE_FIELD_KEY || k === LIVE_CODE_INFO_KEY);
      const poster =
        s === 'posterGeneric' ||
        (s === 'eventTicket' && isPosterEventOnEveryTarget(json as unknown as PassJson));
      expect(keys).toEqual([poster ? LIVE_CODE_INFO_KEY : LIVE_CODE_FIELD_KEY]);
    }
    const issues = validatePass(json as unknown as PassJson, [], {
      passTypeIdentifier: 'pass.a',
      teamIdentifier: 'TEAM',
    }).issues;
    expect(issues.filter((i) => i.code === 'DUPLICATE_FIELD_KEY')).toEqual([]);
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

  it('strips the spaced spelling, in any case', () => {
    const json: Record<string, unknown> = {
      barcodes: [{ message: SCAN, altText: 'live code: E-7' }],
      generic: {},
    };
    withRollingCode(json, emit);
    expect((json.barcodes as { altText: string }[])[0]?.altText).toBe('E-7');
  });

  it('replaces template fields of either reserved key and keeps keys unique', () => {
    const json: Record<string, unknown> = {
      barcodes: [{ message: SCAN, altText: 'E-1' }],
      eventTicket: {
        backFields: [{ key: 'live-code', value: 'x' }],
        additionalInfoFields: [{ key: 'live-code-info', value: 'y' }],
      },
    };
    withRollingCode(json, emit);
    const keys = live(json).map((f) => f?.key);
    expect(keys).toEqual(['live-code']);
  });

  const SEM = { eventName: 'E', venueName: 'V', venueRegionName: 'R', venueRoom: 'Room' };
  const ticket = (extra: Record<string, unknown>): Record<string, unknown> => ({
    barcodes: [{ message: SCAN, altText: 'E-1' }],
    preferredStyleSchemes: ['posterEventTicket'],
    eventTicket: { backFields: [{ key: 'live-code', value: 'x' }] },
    ...extra,
  });

  it('puts the explainer in additionalInfoFields when the ticket is a poster on every target', () => {
    const json = ticket({ nfc: { message: 'm' }, semantics: SEM });
    withRollingCode(json, emit);
    expect(live(json).map((f) => f?.key)).toEqual(['live-code-info']);
  });

  it('keeps it in backFields for a scheme-only ticket without NFC or without semantics', () => {
    for (const extra of [{ semantics: SEM }, { nfc: { message: 'm' } }, {}]) {
      const json = ticket(extra);
      withRollingCode(json, emit);
      expect(live(json).map((f) => f?.key)).toEqual(['live-code']);
    }
  });

  it('adds neither field to a removed pass, and does not touch a pass that never rolled', () => {
    const removed: Record<string, unknown> = { voided: true, generic: {} };
    withRollingCode(removed, emit);
    expect(live(removed)).toEqual([]);
    const plain = { barcodes: [{ message: 'X', altText: 'E-1' }], generic: { backFields: [] } };
    expect(live(plain)).toEqual([]);
  });
});
