import { describe, expect, it } from 'vitest';
import { ALLOW, findSinks, ROOTS, scan } from './check-dom-sinks.ts';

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
      ["trustedTypes.createPolicy.call(tt, 'x', {});", 'policy'],
      ["tt['createPolicy']('x', {});", 'policy'],
      ["el['innerHTML'] = s;", 'html'],
      ['Object.assign(el, { innerHTML: s });', 'html'],
      ["Reflect.set(el, 'innerHTML', s);", 'html'],
      ['frame.srcdoc = s;', 'html'],
      ['el.setHTMLUnsafe(s);', 'html'],
      ['Document.parseHTMLUnsafe(s);', 'html'],
      ["el.setAttribute(\n  'style',\n  s,\n);", 'style-attribute'],
      ['/* note */ el.innerHTML = s;', 'html'],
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
      '/**\n * el.style.cssText = s\n */',
    ])
      expect(ids(web, line), line).toEqual([]);
  });

  it('strips comments but keeps strings that look like them', () => {
    expect(
      ids(web, "/* a\n b */\n// el.innerHTML = s\nconst u = 'http://x'; el.innerHTML = s;"),
    ).toEqual(['html']);
    expect(findSinks(web, '/* a\n b */\nel.innerHTML = s;')[0]).toMatch(/:3: html/);
  });

  it('allows a sink only where ALLOW names it', () => {
    expect(ids('src/web/marketing/pages/pricing.ts', 'el.innerHTML = trustedHtml(s);')).toEqual([]);
    expect(ids('src/web/marketing/pages/pricing.ts', "el.setAttribute('style', s);")).toEqual([
      'style-attribute',
    ]);
    expect(ids('src/web/portal/save-client.ts', 'types.createPolicy(SAVE_POLICY, {});')).toEqual(
      [],
    );
    expect(ids('src/shared/pass-offline.ts', 'tt.createPolicy.call(a, {});')).toEqual([]);
    expect(ids('public/join.js', "tt['createPolicy']('p', {});")).toEqual([]);
    expect(ids('src/web/marketing/pages/other.ts', 'el.innerHTML = s;')).toEqual(['html']);
    expect(ids('src/web/portal/other.ts', 'types.createPolicy(SAVE_POLICY, {});')).toEqual([
      'policy',
    ]);
  });

  it('scans assets/screen-scenes with no allowance of its own, and a missing root is fine', () => {
    expect(findSinks('assets/screen-scenes/screen-x.js', 'svg.innerHTML = m;')[0]).toMatch(
      /^assets\/screen-scenes\/screen-x\.js:1: html: /,
    );
    expect(ROOTS).toContain('assets/screen-scenes');
    expect(ALLOW.filter((a) => a.path.includes('screen-'))).toEqual([]);
    expect(() => scan()).not.toThrow();
  });

  it('reports file and line', () => {
    expect(findSinks('assets/scene-rig/buddy-rig.js', 'a;\nsvg.innerHTML = m;')[0]).toMatch(
      /^assets\/scene-rig\/buddy-rig\.js:2: html: /,
    );
  });

  it('finds nothing in shipped web code and no stale allowance', () => {
    expect(scan()).toEqual({ found: [], stale: [] });
  });
});
