import { afterEach, describe, expect, it } from 'vitest';
import { appendSvg, applyStyle, installHost } from './host.ts';

const NS = 'http://www.w3.org/2000/svg';
const svgRoot = () => document.createElementNS(NS, 'svg');

afterEach(() => {
  globalThis.ErrorStageHost = undefined;
});

describe('appendSvg', () => {
  it('builds svg elements with their attributes, bare ones included', () => {
    const root = svgRoot();
    appendSvg(
      root,
      '<g data-sh transform="translate(2 3)"><rect class="o" x="1" y="2" width="3" height="4" rx="1"/><path d="M0 0L4 4"/></g>',
    );
    const g = root.firstElementChild as SVGGElement;
    expect(g.namespaceURI).toBe(NS);
    expect(g.localName).toBe('g');
    expect(g.hasAttribute('data-sh')).toBe(true);
    expect(g.getAttribute('transform')).toBe('translate(2 3)');
    expect([...g.children].map((c) => c.localName)).toEqual(['rect', 'path']);
    expect(g.querySelector('rect')?.getAttribute('class')).toBe('o');
    expect(g.querySelector('path')?.getAttribute('d')).toBe('M0 0L4 4');
  });

  it('keeps camel-case tags and attributes', () => {
    const root = svgRoot();
    appendSvg(
      root,
      '<defs><linearGradient id="a"><stop offset="0"/></linearGradient><filter id="b"><feGaussianBlur stdDeviation="2"/></filter></defs><svg viewBox="0 0 4 4" preserveAspectRatio="none"/>',
    );
    expect(root.querySelector('linearGradient')?.id).toBe('a');
    expect(root.querySelector('feGaussianBlur')?.getAttribute('stdDeviation')).toBe('2');
    expect(root.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 4 4');
  });

  it('writes a style attribute as CSSOM properties, never as the attribute string', () => {
    const root = svgRoot();
    appendSvg(root, '<text class="t" style="font-size:7px;stroke-linecap:butt">A &amp; B</text>');
    const text = root.querySelector('text') as SVGTextElement;
    expect(text.style.getPropertyValue('font-size')).toBe('7px');
    expect(text.style.getPropertyValue('stroke-linecap')).toBe('butt');
    expect(text.textContent).toBe('A & B');
  });

  it('drops whitespace between tags but keeps text inside text', () => {
    const root = svgRoot();
    appendSvg(root, '<g>\n  <circle r="1"/>\n</g><text> hi </text>');
    expect(root.querySelector('g')?.childNodes).toHaveLength(1);
    expect(root.querySelector('text')?.textContent).toBe(' hi ');
  });

  it('refuses handlers, foreign links and tags outside the set', () => {
    expect(() => appendSvg(svgRoot(), '<rect onload="x()"/>')).toThrow(/onload/);
    expect(() => appendSvg(svgRoot(), '<path href="https://example.test/a"/>')).toThrow(/href/);
    expect(() => appendSvg(svgRoot(), '<path xlink:href="#a"/>')).toThrow(/xlink/);
    expect(() => appendSvg(svgRoot(), '<script>x()</script>')).toThrow(/script/);
    expect(() => appendSvg(svgRoot(), '<foreignObject/>')).toThrow(/foreignObject/);
  });

  it('lets an attribute url() point only at a fragment', () => {
    const el = svgRoot();
    appendSvg(el, '<rect fill="url(#g)" mask="url( \'#m\' )"/>');
    expect(el.querySelector('rect')?.getAttribute('fill')).toBe('url(#g)');
    expect(() => appendSvg(svgRoot(), '<rect fill="url( https://example.test/x)"/>')).toThrow(
      /fill/,
    );
    for (const attr of ['fill', 'stroke', 'filter', 'mask', 'clip-path', 'marker-end'])
      expect(() => appendSvg(svgRoot(), `<rect ${attr}="url(https://example.test/x)"/>`)).toThrow(
        new RegExp(attr),
      );
  });

  it('refuses unbalanced markup', () => {
    expect(() => appendSvg(svgRoot(), '<g><rect/>')).toThrow(/unclosed/);
    expect(() => appendSvg(svgRoot(), '<g></rect>')).toThrow(/unbalanced/);
    expect(() => appendSvg(svgRoot(), '</g>')).toThrow(/unbalanced/);
  });
});

describe('applyStyle', () => {
  it('writes custom properties, priorities and later values in order', () => {
    const el = document.createElement('div');
    applyStyle(el, '--pg:#fff;width:10px; height : 4px !important;width:12px;');
    expect(el.style.getPropertyValue('--pg')).toBe('#fff');
    expect(el.style.width).toBe('12px');
    expect(el.style.getPropertyPriority('height')).toBe('important');
  });
});

describe('the installed host', () => {
  it('replaces children and the inline style', () => {
    installHost();
    const host = globalThis.ErrorStageHost;
    if (!host) throw new Error('host missing');
    const el = document.createElementNS(NS, 'svg');
    host.svg(el, '<g/>');
    host.svg(el, '<circle r="2"/>');
    expect([...el.children].map((c) => c.localName)).toEqual(['circle']);
    const div = document.createElement('div');
    host.css(div, 'width:1px;opacity:.5');
    host.css(div, 'height:2px');
    expect(div.style.width).toBe('');
    expect(div.style.opacity).toBe('');
    expect(div.style.height).toBe('2px');
  });
});
