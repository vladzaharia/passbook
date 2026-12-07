import { expect, it } from 'vitest';
import { SCAN_REFUSED_REASONS } from '../contracts/scan-reasons.ts';
import { SCAN_REASON_COPY } from '../copy/scan.ts';
import { LIVECODE_CASE_COPY } from '../copy/scan-practice.ts';
import { LIVECODE_CASES } from './livecode-cases.ts';

it('every refusal case names a refused reason and takes its words from SCAN_REASON_COPY', () => {
  for (const c of LIVECODE_CASES) {
    if (!c.reason) continue;
    expect(SCAN_REFUSED_REASONS).toContain(c.reason);
    expect(LIVECODE_CASE_COPY[c.persona]).toEqual(SCAN_REASON_COPY[c.reason]);
  }
});

it('only the verified case admits, and no case needs a rolling secret', () => {
  expect(LIVECODE_CASES.filter((c) => !c.reason).map((c) => c.liveCode)).toEqual(['verified']);
  expect(LIVECODE_CASES.filter((c) => c.reason).every((c) => c.liveCode === null)).toBe(true);
});
