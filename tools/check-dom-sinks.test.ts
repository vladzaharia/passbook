import { describe, expect, it } from 'vitest';
import { findSinks, scan } from './check-dom-sinks.ts';

const web = 'src/web/ui/x.ts';
const ids = (rel: string, line: string) => findSinks(rel, line).map((f) => f.split(': ')[1]);

describe('check-dom-sinks', () => {
  it('finds every blocked sink', () => {
    for (const [line, id] of [
      ['svg.innerHTML = markup();', 'html'],
      ['el.outerHTML = s;', 'html'],
      ["el.insertAdjacentHTML('beforeend', s);", 'html'],
      ['new DOMParser().parseFromString(s, "image/svg+xml");', 'html'],
      ['range.createContextualFragment(s);', 'html'],
      ['document.write(s);', 'html'],
      ['<div dangerouslySetInnerHTML={{ __html: s }} />', 'html'],
      ["const st = document.createElement('style');", 'style-element'],
      ['doc.createElementNS(NS, "style")', 'style-element'],
      ["el.setAttribute('style', 'color:red');", 'style-attribute'],
      ['el.style.cssText = `width:` + w;', 'style-string'],
      ["el.style = 'color:red';", 'style-string'],
      ["trustedTypes.createPolicy('x', {});", 'policy'],
    ] as const)
      expect(ids(web, line), line).toEqual([id]);
  });

  it('passes CSSOM writes, reads and comments', () => {
    for (const line of [
      "el.style.setProperty('--pg', c);",
      'el.style.transform = `scale(2)`;',
      'const html = el.innerHTML;',
      'if (el.innerHTML === "") done();',
      "el.setAttribute('class', 'o');",
      "document.createElement('div');",
      '// svg.innerHTML = markup() was the bug',
      ' * el.style.cssText = s',
    ])
      expect(ids(web, line), line).toEqual([]);
  });

  it('allows a sink only where ALLOW names it', () => {
    expect(ids('src/web/marketing/pages/a.ts', 'el.innerHTML = trustedHtml(s);')).toEqual([]);
    expect(ids('src/web/marketing/pages/a.ts', "el.setAttribute('style', s);")).toEqual([
      'style-attribute',
    ]);
    expect(ids('src/web/portal/save-client.ts', 'types.createPolicy(SAVE_POLICY, {});')).toEqual(
      [],
    );
    expect(ids('src/web/portal/other.ts', 'types.createPolicy(SAVE_POLICY, {});')).toEqual([
      'policy',
    ]);
  });

  it('reports file and line', () => {
    expect(findSinks('assets/error-scenes/buddy-rig.js', 'a;\nsvg.innerHTML = m;')[0]).toMatch(
      /^assets\/error-scenes\/buddy-rig\.js:2: html: /,
    );
  });

  it('finds nothing in shipped web code and no stale allowance', () => {
    expect(scan()).toEqual({ found: [], stale: [] });
  });
});
