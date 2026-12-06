import { createElement, type ReactElement, type ReactNode, useId, useMemo } from 'react';
import { PLAN_ICONS } from '@/generated/plan-icons.ts';
import { cn } from '@/web/lib/cn.ts';

export interface PlanIconProps {
  /** Preset id: trial, starter, standard, business, premium, enterprise, legacy. */
  id: string;
  /** Decorative unless labelled. */
  label?: string;
  /** One colour (currentColor) instead of the ticket's own. */
  mono?: boolean;
  className?: string;
}

const SVG_TAGS = new Set([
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

const parsed = new Map<string, ReactElement>();

/**
 * The generated svg (tools/build-plan-icons.ts: svg, g, path, circle, rect, defs and mask, double-quoted
 * attributes, no text) as React elements. The page enforces Trusted Types, so it is never set as innerHTML.
 */
function svgElement(markup: string, instance?: string): ReactElement {
  const own = instance !== undefined && markup.includes(' id="');
  const hit = own ? undefined : parsed.get(markup);
  if (hit) return hit;
  if (own) markup = withUniqueIds(markup, instance);
  const stack: { tag: string; props: Record<string, unknown>; kids: ReactNode[] }[] = [];
  let root: ReactElement | undefined;
  for (const [, close, tag = '', attrs = '', self] of markup.matchAll(
    /<(\/?)([a-zA-Z]+)([^>]*?)(\/?)>/g,
  )) {
    if (close) {
      const done = stack.pop();
      if (!done) throw new Error('unbalanced svg');
      const el = createElement(done.tag, done.props, ...done.kids);
      const parent = stack.at(-1);
      if (parent) parent.kids.push(el);
      else root = el;
      continue;
    }
    const props: Record<string, unknown> = {};
    if (!SVG_TAGS.has(tag)) throw new Error(`svg tag <${tag}> is not allowed`);
    for (const [, name = '', value = ''] of attrs.matchAll(/([a-zA-Z][a-zA-Z0-9:-]*)="([^"]*)"/g)) {
      if (name === 'style') props.style = styleObject(value);
      else if (name === 'class') props.className = value;
      else if (/^(data|aria)-/.test(name)) props[name] = value;
      else props[name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = value;
    }
    if (!self) {
      stack.push({ tag, props, kids: [] });
      continue;
    }
    const el = createElement(tag, props);
    const parent = stack.at(-1);
    if (parent) parent.kids.push(el);
    else root = el;
  }
  if (!root) throw new Error('empty svg');
  if (!own) parsed.set(markup, root);
  return root;
}

const camel = (name: string) =>
  name.startsWith('--') ? name : name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** Whether this browser parses the value; true where CSS.supports is missing (jsdom, SSR keep the last). */
const supported = (property: string, value: string) => {
  const css = (globalThis as { CSS?: { supports?: (p: string, v: string) => boolean } }).CSS;
  return typeof css?.supports !== 'function' || css.supports(property, value);
};

/**
 * `a:b;c:d` as a style object. A property written twice is a fallback then an upgrade (a hex, then
 * color-mix()): the last value wins where the browser parses it, else the first.
 */
const styleObject = (css: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const d of css.split(';')) {
    const at = d.indexOf(':');
    if (at < 0) continue;
    const name = d.slice(0, at).trim();
    const value = d.slice(at + 1).trim();
    if (!(name in out) || supported(name, value)) out[name] = value;
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [camel(k), v]));
};

/** Two copies of an icon on one page must not share mask ids: `~<instance>` goes on every id and reference. */
const withUniqueIds = (markup: string, instance: string): string =>
  markup
    .replace(/ id="([^"]+)"/g, (_, id: string) => ` id="${id}~${instance}"`)
    .replace(/url\(#([^)]+)\)/g, (_, id: string) => `url(#${id}~${instance})`);

/** The icon's svg with ids made unique for this instance. */
export function useSvg(markup: string | undefined): ReactElement | null {
  const instance = useId().replace(/\W/g, '');
  return useMemo(() => (markup ? svgElement(markup, instance) : null), [markup, instance]);
}

/** A plan's ticket icon. */
export function PlanIcon({ id, label, mono, className }: PlanIconProps) {
  const icon = PLAN_ICONS[id];
  const svg = useSvg(mono ? icon?.mono : icon?.svg);
  if (!icon) return null;
  return (
    <span
      data-plan-icon={id}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn('inline-flex size-5 shrink-0 [&>svg]:size-full', className)}
    >
      {svg}
    </span>
  );
}
