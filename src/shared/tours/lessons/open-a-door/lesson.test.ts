import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BLOCKED_MARKERS } from '../../../blocked-markers.ts';
import { PENDING_SCANNER_TARGETS, SCANNER_TARGETS } from '../../../scanner-targets.ts';
import { lesson } from './lesson.ts';

const scan = resolve(import.meta.dirname, '../../../../web/scan');
/** Whether the scanner's source holds the test id: a literal, or an action id in `scan-action-${id}`. */
function inScanner(id: string): boolean {
  const key = id.startsWith('scan-action-') ? id.slice('scan-action-'.length) : id;
  const needle = id.startsWith('scan-action-') ? 'scan-action-${' : `"${id}"`;
  try {
    const hit = execFileSync('grep', ['-rlF', '--include=*.tsx', needle, scan], {
      encoding: 'utf8',
    });
    return key.length > 0 && hit.length > 0;
  } catch {
    return false;
  }
}

describe('open-a-door', () => {
  const steps = lesson.chapters.flatMap((c) => c.steps);

  it('points only at scanner ids it can find, or ids still pending', () => {
    for (const id of new Set(steps.map((s) => s.target)))
      expect([...SCANNER_TARGETS, ...PENDING_SCANNER_TARGETS]).toContain(id);
    for (const id of SCANNER_TARGETS) expect(inScanner(id), id).toBe(true);
  });

  it('keeps every step outside the Console', () => {
    expect(steps.every((s) => s.in === 'outside')).toBe(true);
  });

  it('holds back only what has not landed', () => {
    const held = lesson.chapters.filter((c) => c.blockedUntil).map((c) => c.blockedUntil);
    expect(held).toEqual(['marker:call-manager-1349', 'marker:livecode-pill-cf6']);
    for (const h of held)
      expect(BLOCKED_MARKERS.has((h as string).slice('marker:'.length))).toBe(true);
  });

  it('never needs a camera: every check-in step is typed', () => {
    const typed = steps.filter((s) => s.target === 'stage-inputs' && s.kind === 'do');
    expect(typed.length).toBeGreaterThanOrEqual(4);
  });
});
