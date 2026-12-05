import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VERDICT_COLORS } from '../../../worker/modules/prints/staff-kit-tokens.ts';

// The worker project stubs CSS imports, so the printed kit's pin to the scanner's tokens lives here.
const css = readFileSync('src/web/scan/ui/scan.css', 'utf8');
const token = (name: string) => css.match(new RegExp(`--scan-${name}:\\s*(#[0-9a-f]{6})`))?.[1];

describe('scan.css verdict tokens', () => {
  it('match the colours the staff kit prints', () => {
    expect(token('ok')).toMatch(/^#/);
    expect(VERDICT_COLORS).toEqual({
      green: token('ok'),
      yellow: token('heads'),
      red: token('refused'),
      grey: token('system'),
    });
  });
});
