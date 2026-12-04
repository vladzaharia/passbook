import { describe, expect, it } from 'vitest';
import { resolvePaper } from './paper.ts';
import { paperContent } from './paper-content-static.ts';
import { EVENT_MANIFEST, EVENT_PASS } from './paper-fixtures.ts';
import { paperManifestIssues } from './paper-static.ts';

const SCAN = 'ABCD EFGH 1234';

const bound = (expr: string) =>
  paperContent({
    slots: [{ id: 's' }],
    passJson: EVENT_PASS,
    manifest: EVENT_MANIFEST as never,
    personalization: { ticketNo: SCAN },
    design: resolvePaper({
      schema: 1,
      size: 'a4',
      barcode: 'qr',
      custom: { slots: { s: { expr } } },
    }),
    scanCode: SCAN,
  }).bound ?? {};

describe('re-encoding filters in a printed expression', () => {
  it('binds a plain expression of a safe input', () => {
    expect(JSON.stringify(bound('{{input.name}}'))).not.toContain('%20');
  });

  it.each(['url', 'html'])('prints nothing for the %s filter on a credential with a space', (f) => {
    const out = JSON.stringify(bound(`{{input.ticketNo|${f}}}`));
    expect(out).not.toContain('%20');
    expect(out).not.toContain('ABCD');
    expect(bound(`{{input.ticketNo|${f}}}`)).toEqual({});
  });

  it('flags the filter at save time', () => {
    const issues = paperManifestIssues({
      ...EVENT_MANIFEST,
      paper: { schema: 1, size: 'a4', barcode: 'qr', terms: '{{input.name|url}}' },
    } as never);
    expect(issues.some((i) => i.code === 'PAPER_EXPR')).toBe(true);
  });
});
