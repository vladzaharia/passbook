// Gate for designer svg before it becomes generated data: tags and attributes are allow-listed, and
// anything that can reference or run something outside the document is refused. Runs in `npm run gen`
// and in tests, so a bad file fails the build rather than the render.
export const SVG_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'rect',
  'defs',
  'mask',
]);

export const SVG_ATTRS = new Set([
  'xmlns',
  'id',
  'class',
  'style',
  'd',
  'x',
  'y',
  'width',
  'height',
  'rx',
  'ry',
  'cx',
  'cy',
  'r',
  'x1',
  'y1',
  'x2',
  'y2',
  'points',
  'viewBox',
  'overflow',
  'transform',
  'role',
  'aria-label',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-opacity',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'stroke-miterlimit',
  'opacity',
  'pathLength',
  'vector-effect',
  'maskUnits',
  'maskContentUnits',
  'mask',
  'clip-path',
  'filter',
]);

const REFERENCING = new Set(['fill', 'stroke', 'style', 'mask', 'clip-path', 'filter']);
const LOCAL_URL = /^url\(\s*#[\w-]+\s*\)$/;

const urlsAreLocal = (value: string): boolean =>
  (value.match(/url\([^)]*\)?/gi) ?? []).every((u) => LOCAL_URL.test(u));

/** Throws on the first thing the rules refuse; `where` names the source in the message. */
export function assertSafeSvg(svg: string, where: string): void {
  const fail = (why: string): never => {
    throw new Error(`svg ${where}: ${why}`);
  };
  if (/<!|<\?|&\w+;|&#/.test(svg)) fail('declarations, comments and entities are not allowed');
  for (const [, close, tag = '', attrs = ''] of svg.matchAll(/<(\/?)([a-zA-Z][\w:-]*)([^>]*)>/g)) {
    if (close) continue;
    if (!SVG_TAGS.has(tag)) fail(`<${tag}> is not allowed`);
    for (const [, name = '', value = ''] of attrs.matchAll(/([a-zA-Z][\w:-]*)="([^"]*)"/g)) {
      if (/^on/i.test(name)) fail(`event attribute ${name}`);
      if (/href$/i.test(name)) fail(`${name} is not allowed`);
      const known = SVG_ATTRS.has(name) || /^(data|aria)-[\w-]+$/.test(name);
      if (!known) fail(`attribute ${name} is not allowed on <${tag}>`);
      if (/javascript:|data:|expression\(|@import|\\/i.test(value) && name !== 'd')
        fail(`${name} holds a script or import`);
      if (REFERENCING.has(name) || /url\(/i.test(value)) {
        if (!urlsAreLocal(value)) fail(`${name} may reference only url(#id)`);
      }
    }
  }
}
