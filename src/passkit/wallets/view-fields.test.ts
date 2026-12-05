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

  it('returns for unterminated and repeated anchor openings', () => {
    for (const unit of ["<a href='", '<a href="', '<a ', "<a href='x'>"]) {
      expect(parseLinks(unit.repeat(100_000 / unit.length), '')).toEqual([]);
    }
    expect(parseLinks("<a href='".repeat(450), '')).toEqual([]);
  });

  it('reads quoted, spaced and multiple anchors', () => {
    const html =
      '<A  HREF = "tel:+1555">Call</A> and <a class="x" href=\'mailto:a@b.test\' id=1>Mail</a>';
    expect(parseLinks(html, '').map((l) => [l.kind, l.url, l.text])).toEqual([
      ['tel', 'tel:+1555', 'Call'],
      ['mailto', 'mailto:a@b.test', 'Mail'],
    ]);
  });

  it('tries the next href in the same tag when the first does not parse', () => {
    expect(
      parseLinks('<a data-href=x href="https://y.test">t</a>', '').map((l) => [l.url, l.text]),
    ).toEqual([['https://y.test', 't']]);
  });

  it('reads an uppercase tag when the value holds a character that lowercases longer', () => {
    expect(
      parseLinks('<A HREF="https://y.test/\u0130">t</A>', '').map((l) => [l.url, l.text]),
    ).toEqual([['https://y.test/\u0130', 't']]);
  });
});
