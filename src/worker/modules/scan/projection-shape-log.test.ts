import { afterEach, describe, expect, it, vi } from 'vitest';
import { scanValueSafe } from './projection-privacy.ts';
import type { Found } from './resolve.ts';

const CODE = 'K7M4Q2WXABCDEFGHJKLMNPQRST'.slice(0, 26);
const found = { pass: { orgId: 'org-shape' } } as unknown as Found;

afterEach(() => vi.restoreAllMocks());

describe('a scan-code-shaped value in a projection', () => {
  it('is dropped whoever the code belongs to, in nested values and embedded text', () => {
    for (const value of [
      CODE,
      CODE.toLowerCase(),
      `${CODE.slice(0, 4)}-${CODE.slice(4, 8)}-${CODE.slice(8, 12)}-${CODE.slice(12, 16)}-${CODE.slice(16, 20)}-${CODE.slice(20, 24)}-${CODE.slice(24)}`,
      `ref ${CODE}.`,
      { note: [CODE] },
    ])
      expect(scanValueSafe(found, value, [])).toBe(false);
  });

  it('keeps ordinary values', () => {
    for (const value of [
      CODE.slice(1),
      `${CODE}A`,
      'SPRING SEASON PASS GOLD TIER',
      'a lower-case sentence of words',
      '0190c6b2-7f3a-7c11-9a4e-5b2d8e1f3a60',
      'K7M4Q2WX',
      7,
    ])
      expect(scanValueSafe(found, value, [])).toBe(true);
  });

  it('logs one shape-only line per projection with the org id and surface, never the value', () => {
    const lines: string[] = [];
    vi.spyOn(console, 'info').mockImplementation((line: string) => lines.push(line));
    const spellings: string[] = [];
    scanValueSafe(found, [CODE, CODE.toLowerCase()], spellings);
    scanValueSafe(found, CODE, spellings);
    expect(lines).toHaveLength(1);
    const entry = JSON.parse(lines[0] ?? '{}');
    expect(entry).toMatchObject({
      event: 'scan.projection_shape_dropped',
      code: 'SCAN_PROJECTION_SHAPE_DROPPED',
      orgId: 'org-shape',
      surface: 'scan-input',
    });
    expect(lines[0]).not.toContain(CODE);
  });
});
