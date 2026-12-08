// The error scenes' DOM writer. The rig builds markup and style strings; this turns them into nodes
// (createElementNS) and CSSOM writes, so the scenes run under Trusted Types and `style-src 'self'`.
// It rides in the rig chunk; the rig reads it as globalThis.ErrorStageHost.
import { svgTokens } from '../svg-markup.tsx';

const NS = 'http://www.w3.org/2000/svg';
/** The tags the rig, props and scenes draw with. */
const TAGS = new Set([
  'svg',
  'g',
  'defs',
  'path',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'stop',
  'linearGradient',
  'radialGradient',
  'pattern',
  'filter',
  'feGaussianBlur',
  'mask',
  'clipPath',
]);
/** A url() that leaves the document: only `url(#id)` may appear, in a style or in any attribute. */
const FOREIGN_URL = /url\((?!\s*['"]?#)/i;
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" };
const decode = (text: string) =>
  text.replace(/&(amp|lt|gt|quot|#39);/g, (whole, name: string) => ENTITIES[name] ?? whole);

/** `a:b;c:d` as CSSOM writes in order: a later value the browser parses wins, as in a style attribute. */
export function applyStyle(el: ElementCSSInlineStyle, css: string): void {
  for (const declaration of css.split(';')) {
    const at = declaration.indexOf(':');
    if (at < 0) continue;
    const raw = declaration.slice(at + 1).trim();
    const value = raw.replace(/\s*!important$/i, '');
    if (FOREIGN_URL.test(value)) throw new Error('scene style url() must point at a fragment');
    el.style.setProperty(declaration.slice(0, at).trim(), value, value === raw ? '' : 'important');
  }
}

/** Appends the svg the markup describes to `parent`. Throws on a tag or attribute outside the set. */
export function appendSvg(parent: Element, markup: string): void {
  const doc = parent.ownerDocument;
  const stack: Element[] = [parent];
  for (const token of svgTokens(markup)) {
    const top = stack.at(-1) ?? parent;
    if ('text' in token) {
      if (token.text.trim() || top.localName === 'text' || top.localName === 'tspan') {
        top.appendChild(doc.createTextNode(decode(token.text)));
      }
      continue;
    }
    if (token.close) {
      if (stack.length < 2 || top.localName !== token.tag)
        throw new Error(`unbalanced </${token.tag}>`);
      stack.pop();
      continue;
    }
    if (!TAGS.has(token.tag)) throw new Error(`scene tag <${token.tag}> is not allowed`);
    const el = doc.createElementNS(NS, token.tag);
    for (const [name, value = ''] of token.attrs) {
      if (
        /^on/i.test(name) ||
        name.includes(':') ||
        (/href$/i.test(name) && !value.startsWith('#')) ||
        FOREIGN_URL.test(value)
      ) {
        throw new Error(`scene attribute ${name} is not allowed`);
      }
      if (name === 'style') applyStyle(el, value);
      else el.setAttribute(name, value);
    }
    top.appendChild(el);
    if (!token.self) stack.push(el);
  }
  if (stack.length > 1) throw new Error('unclosed scene markup');
}

export interface StageHost {
  /** Replaces the element's children with the markup's svg. */
  svg(el: Element, markup: string): void;
  /** Replaces the element's inline style with the declarations. */
  css(el: ElementCSSInlineStyle, css: string): void;
}

declare global {
  var ErrorStageHost: StageHost | undefined;
}

const host: StageHost = {
  svg(el, markup) {
    el.replaceChildren();
    appendSvg(el, markup);
  },
  css(el, css) {
    const style = el.style;
    for (let i = style.length; i--; ) style.removeProperty(style.item(i));
    applyStyle(el, css);
  },
};

/** Gives the rig its DOM writer. Call before the rig mounts a scene. */
export function installHost(): void {
  globalThis.ErrorStageHost = host;
}
