import { type RefObject, useEffect, useState } from 'react';
import type { Box } from './place.ts';

export interface Measured {
  box: Box;
  /** Every run of text on the form, in stage pixels: chips stay off these. */
  avoid: Box[];
  bounds: { w: number; h: number };
}

const same = (a: Box, b: Box) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const sameAll = (a: Measured, b: Measured) =>
  same(a.box, b.box) &&
  a.bounds.w === b.bounds.w &&
  a.bounds.h === b.bounds.h &&
  a.avoid.length === b.avoid.length &&
  a.avoid.every((v, i) => same(v, b.avoid[i] as Box));

interface Scope {
  doc: ParentNode;
  /** The iframe holding it, when it is not the page: its pixels are scaled with the phone. */
  frame: HTMLIFrameElement | null;
}

function scopesOf(root: HTMLElement): Scope[] {
  const scopes: Scope[] = [{ doc: root, frame: null }];
  for (const frame of Array.from(root.querySelectorAll('iframe'))) {
    const doc = frame.contentDocument;
    if (doc?.body) scopes.push({ doc, frame });
  }
  return scopes;
}

/** The first match of `selector` in the stage or in a frame, and the stage's text, all in the stage's own pixels (so scaled content measures true). */
export function measure(root: HTMLElement, selector: string): Measured | null {
  const o = root.getBoundingClientRect();
  const toStage = (r: DOMRect, frame: HTMLIFrameElement | null): Box => {
    if (!frame) return { x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height };
    const f = frame.getBoundingClientRect();
    const k = frame.offsetWidth ? f.width / frame.offsetWidth : 1;
    return {
      x: f.left - o.left + r.left * k,
      y: f.top - o.top + r.top * k,
      w: r.width * k,
      h: r.height * k,
    };
  };
  let box: Box | null = null;
  const avoid: Box[] = [];
  for (const { doc, frame } of scopesOf(root)) {
    const target = doc.querySelector(selector);
    if (target && !box) box = toStage(target.getBoundingClientRect(), frame);
    const node = doc as Node;
    const owner = node.nodeType === 9 ? (node as Document) : (node.ownerDocument ?? document);
    const walker = owner.createTreeWalker(
      node,
      4 /* NodeFilter.SHOW_TEXT: the frame's realm has its own */,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.nodeValue?.trim() || n.parentElement?.closest('.pf-marker, .pf-chip, style, script'))
        continue;
      const range = owner.createRange();
      range.selectNodeContents(n);
      // jsdom has no Range rects; the parent element is the coarser stand-in.
      const rect = range.getBoundingClientRect?.() ?? n.parentElement?.getBoundingClientRect();
      if (!rect) continue;
      const r = toStage(rect, frame);
      if (r.w > 0 && r.h > 0) avoid.push(r);
    }
    for (const el of Array.from(doc.querySelectorAll('a, button'))) {
      if (el.closest('.pf-marker, .pf-chip')) continue;
      const r = toStage(el.getBoundingClientRect(), frame);
      if (r.w > 0 && r.h > 0) avoid.push(r);
    }
  }
  return box ? { box, avoid, bounds: { w: o.width, h: o.height } } : null;
}

/** Re-measures when the stage, the target, a frame or a late image changes. */
export function useMeasured(
  stage: RefObject<HTMLElement | null>,
  selector: string,
): Measured | null {
  const [value, setValue] = useState<Measured | null>(null);
  useEffect(() => {
    const root = stage.current;
    if (!root) return;
    const run = () => {
      const next = measure(root, selector);
      setValue((prev) => (next && prev && sameAll(prev, next) ? prev : next));
    };
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(run);
    const watched = new Set<Element>();
    const watch = () => {
      for (const { doc } of scopesOf(root)) {
        for (const el of [doc.querySelector(selector), (doc as Document).body]) {
          if (el && !watched.has(el)) {
            watched.add(el);
            resize?.observe(el);
          }
        }
      }
    };
    const frames = new Set<HTMLIFrameElement>();
    const onFrame = () => {
      watch();
      run();
    };
    const hook = () => {
      for (const frame of Array.from(root.querySelectorAll('iframe'))) {
        if (!frames.has(frame)) {
          frames.add(frame);
          frame.addEventListener('load', onFrame);
          frame.contentDocument?.addEventListener('load', run, true);
        }
      }
    };
    const change = () => {
      hook();
      watch();
      run();
    };
    change();
    resize?.observe(root);
    root.addEventListener('load', run, true);
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(change);
    mutations?.observe(root, { childList: true, subtree: true });
    document.fonts?.ready.then(run);
    return () => {
      resize?.disconnect();
      mutations?.disconnect();
      root.removeEventListener('load', run, true);
      for (const frame of frames) frame.removeEventListener('load', onFrame);
    };
  }, [stage, selector]);
  return value;
}
