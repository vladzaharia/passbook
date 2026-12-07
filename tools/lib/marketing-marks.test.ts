import { describe, expect, it } from 'vitest';
import { BRAND_MARKS } from '../../src/generated/brand-marks.ts';
import { inlineMarks } from './marketing-marks.ts';

const marks = {
  a: {
    mark: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M1 1"/></svg>',
    mono: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 2"/></svg>',
    ticket:
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><path d="M0 0"/><g transform="translate(9 8) scale(1.25)"><path d="M3 3"/></g></svg>',
  },
};

describe('marketing mark tokens', () => {
  it('fills the foil mark, mono mark and ticket glyph without a namespace URL', () => {
    const out = inlineMarks('<!--mark:a--><!--mark:a:mono--><!--glyph:a-->', marks);
    expect(out).toContain(
      '<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"><path d="M1 1"/>',
    );
    expect(out).toContain('d="M2 2"');
    expect(out).toContain(
      '<svg class="fx-glyph" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"><path d="M3 3"/></svg>',
    );
    expect(out).not.toMatch(/https?:|xmlns/);
  });

  it('fails on an unknown brand', () => {
    expect(() => inlineMarks('<!--mark:zz-->', marks)).toThrow(/no brand/);
  });

  it('every generated brand but the staff-only one has a glyph and a mark', () => {
    for (const id of Object.keys(BRAND_MARKS).filter((b) => b !== 'greenlight')) {
      const out = inlineMarks(`<!--glyph:${id}--><!--mark:${id}-->`, BRAND_MARKS);
      expect(out, id).not.toMatch(/https?:|xmlns/);
    }
  });
});
