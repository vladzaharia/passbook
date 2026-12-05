import { describe, expect, it } from 'vitest';
import { parseLinks } from './view-fields.ts';

describe('parseLinks', () => {
  it('reads anchors of an attributed value', () => {
    expect(parseLinks('<a href="https://a.test">A</a>', '')).toEqual([
      { kind: 'web', url: 'https://a.test', text: 'A' },
    ]);
  });

  it('reads only the first 4000 characters of an attributed value', () => {
    const late = `${' '.repeat(4000)}<a href="https://late.test">x</a>`;
    expect(parseLinks(late, '')).toEqual([]);
    expect(parseLinks(`<a href="https://a.test">A</a>${'<'.repeat(100_000)}`, '')).toHaveLength(1);
  });
});
