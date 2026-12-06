import { createElement, type ReactNode } from 'react';

const TAG = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+="[^"]*")*)\s*(\/?)>/g;
const ATTR = /([\w:-]+)="([^"]*)"/g;

const camel = (name: string) =>
  name.startsWith('aria-') || name.startsWith('data-')
    ? name
    : name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/**
 * React elements for a static SVG string from the build-time registry (tags and quoted attributes
 * only). Pages that require Trusted Types refuse `innerHTML`, so nothing here sets it.
 */
export function svgElement(markup: string): ReactNode {
  const root: { children: ReactNode[] } = { children: [] };
  const stack: { tag: string; props: Record<string, string>; children: ReactNode[] }[] = [];
  let key = 0;
  const push = (node: ReactNode) => (stack.at(-1) ?? root).children.push(node);
  for (const m of markup.matchAll(TAG)) {
    const [, closing, tag = '', attrs = '', selfClose] = m;
    if (closing) {
      const done = stack.pop();
      if (done) push(createElement(done.tag, done.props, ...done.children));
      continue;
    }
    const props: Record<string, string> = { key: String(key++) };
    for (const a of attrs.matchAll(ATTR)) props[camel(a[1] ?? '')] = a[2] ?? '';
    if (selfClose) push(createElement(tag, props));
    else stack.push({ tag, props, children: [] });
  }
  return root.children;
}
