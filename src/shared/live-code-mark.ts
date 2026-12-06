// The LiveCode mark as plain shape nodes: one source for the kit component, the SSR twin and
// tools/build-livecode-mark.ts (which writes assets/livecode/*.svg). The outlined wordmark paths
// come from src/generated/live-code-mark.ts. State colours are the shared tokens, used as given.

import { LC_PILL_WORD, LC_WORD, LC_WORD_BOX } from '../generated/live-code-mark.ts';
import { LIVE_CODE_COPY } from './copy/live-code.ts';
import {
  CLOSED_OFFSETS,
  LIVE_CODE_GEOMETRY,
  type LiveCodeNode,
  type LiveCodePaint,
  type LiveCodeScheme,
  type LiveCodeShape,
  type LiveCodeSpec,
  type LiveCodeState,
  type LiveCodeTone,
  liveCodeShape,
  OPEN_O,
  OPEN_OFFSETS,
  palette,
  RING,
} from './live-code-mark-paint.ts';

export {
  LIVE_CODE_GEOMETRY,
  LIVE_CODE_TICK_BELOW,
  type LiveCodeForm,
  type LiveCodeNode,
  type LiveCodePaint,
  type LiveCodeScheme,
  type LiveCodeShape,
  type LiveCodeSpec,
  type LiveCodeState,
  type LiveCodeTone,
  liveCodeShape,
} from './live-code-mark-paint.ts';

const ringPath = (a: Record<string, string | number>): LiveCodeNode => ({
  tag: 'path',
  a: { d: RING, pathLength: 100, ...a },
});
const seg = (a: Record<string, string | number>, o?: number): LiveCodeNode =>
  ringPath({ class: 'lc-seg', ...(o === undefined ? {} : { style: `--o:${o}` }), ...a });

const core = (shape: LiveCodeShape, fill: string): LiveCodeNode =>
  shape === 'tick'
    ? {
        tag: 'rect',
        a: { class: 'lc-core', x: 8.571, y: 8.571, width: 6.857, height: 6.857, rx: 1.2, fill },
      }
    : {
        tag: 'g',
        a: { class: 'lc-core' },
        kids: [
          [6, 6],
          [13, 6],
          [6, 13],
        ].map(([x, y], i) => ({
          tag: 'rect',
          a: {
            class: `lc-m lc-m${i}`,
            x: x as number,
            y: y as number,
            width: 5,
            height: 5,
            rx: 0.9,
            fill,
          },
        })),
      };

const glyph = (cls: string, d: string, stroke: string, strokeWidth: number): LiveCodeNode => ({
  tag: 'path',
  a: { class: cls, d, stroke, strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round' },
});

interface MarkOptions {
  shape: LiveCodeShape;
  tone: LiveCodeTone;
  state: LiveCodeState;
  scheme: LiveCodeScheme;
  paint?: LiveCodePaint;
  bake?: boolean;
}

/** The ring, head and centre (or check, glyph) on the 24 unit grid. */
function markNodes({ shape, tone, state, scheme, paint, bake }: MarkOptions): LiveCodeNode[] {
  const mono = tone === 'mono';
  const pal = palette(scheme, paint);
  const ink = mono ? 'currentColor' : pal.ink;
  const head = mono ? 'currentColor' : pal.head;
  const tint = (baked: string, token: string) => (bake ? (mono ? 'currentColor' : baked) : token);
  const off = tint(LIVE_CODE_GEOMETRY.offline[scheme], 'var(--lc-offline)');
  const warn = tint(LIVE_CODE_GEOMETRY.caution[scheme], 'var(--lc-caution)');
  const ok = mono ? 'currentColor' : bake ? ink : 'var(--lc-ok)';
  const check = LIVE_CODE_GEOMETRY.check[shape];
  const ringG = (kids: LiveCodeNode[]): LiveCodeNode => ({
    tag: 'g',
    a: { class: 'lc-ring' },
    kids,
  });
  const hidden = (stroke: string) =>
    ringPath({
      class: 'lc-head',
      stroke,
      strokeWidth: 2,
      strokeOpacity: 0,
      strokeDasharray: '0.001 99.999',
      strokeDashoffset: -83,
    });
  const closedSeg = (stroke: string) =>
    seg({
      stroke,
      strokeWidth: 2,
      strokeLinecap: 'butt',
      strokeDasharray: '100 0',
      strokeDashoffset: 0,
    });

  if (state === 'offline' || state === 'expired') {
    const c = state === 'offline' ? off : warn;
    const g = state === 'offline' ? LIVE_CODE_GEOMETRY.dots : LIVE_CODE_GEOMETRY.clock[shape];
    return [ringG([closedSeg(c)]), hidden(c), glyph('lc-glyph', g, c, check.strokeWidth)];
  }
  if (state === 'reconnecting') {
    const L = LIVE_CODE_GEOMETRY.reconnecting;
    const kids = mono
      ? [
          seg({
            stroke: 'currentColor',
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeDasharray: '12 16 6 14 16 12.5 9 14.5',
            strokeDashoffset: 8.5,
          }),
        ]
      : [0, 2, 5, 7].map((c, j) => {
          const len = L[j] as number;
          const centre = 0.83 - 0.06 - 0.045 - (3 - j) / 4;
          return seg({
            stroke: pal.closed[c] as string,
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeDasharray: `${len} ${100 - len}`,
            strokeDashoffset: Math.round((-centre * 100 + len / 2) * 100) / 100,
          });
        });
    return [ringG(kids), { tag: 'g', a: { opacity: 0.35 }, kids: [core(shape, ink)] }];
  }
  if (state === 'closed' || state === 'sealed' || state === 'verified') {
    const kids = mono
      ? [closedSeg('currentColor')]
      : pal.closed.map((stroke, i) =>
          seg({
            stroke,
            strokeWidth: 2,
            strokeLinecap: 'butt',
            strokeDasharray: LIVE_CODE_GEOMETRY.closedDash,
            strokeDashoffset: CLOSED_OFFSETS[i] as number,
          }),
        );
    const nodes = [ringG(kids), hidden(head)];
    if (state === 'verified') nodes.push(glyph('lc-check', check.d, ok, check.strokeWidth));
    if (state === 'sealed') nodes.push(core(shape, ink));
    return nodes;
  }
  const kids = mono
    ? [
        seg(
          {
            stroke: 'currentColor',
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeDasharray: '74 26',
            strokeDashoffset: -3,
          },
          0.758,
        ),
      ]
    : pal.open.map((stroke, i) =>
        seg(
          {
            stroke,
            strokeWidth: 2,
            strokeLinecap: i < 6 ? 'butt' : 'round',
            strokeDasharray: LIVE_CODE_GEOMETRY.openDash,
            strokeDashoffset: OPEN_OFFSETS[i] as number,
          },
          OPEN_O[i],
        ),
      );
  return [
    ringG(kids),
    ringPath({
      class: 'lc-head',
      stroke: head,
      strokeWidth: 4.4,
      strokeLinecap: 'round',
      strokeDasharray: '0.001 99.999',
      strokeDashoffset: -83,
    }),
    core(shape, ink),
  ];
}

const wordPath = (d: string, fill: string): LiveCodeNode => ({ tag: 'path', a: { d, fill } });

export interface LiveCodeSvg {
  width: number;
  height: number;
  viewBox: string;
  label: string;
  className: string;
  /** Extra root attributes (`data-k`, `data-beat`) for the motion layer. */
  root: Record<string, string>;
  kids: LiveCodeNode[];
}

/** One SVG document as data: attributes of the root and its child nodes. */
export function liveCodeSvg(spec: LiveCodeSpec = {}): LiveCodeSvg {
  const form = spec.form ?? 'mark';
  const tone = spec.tone ?? 'foil';
  const state = spec.state ?? 'open';
  const scheme = spec.scheme ?? 'light';
  const size = spec.size ?? 24;
  const shape = liveCodeShape(size);
  const name = LIVE_CODE_COPY.name;
  const label =
    state === 'open' || state === 'closed' || state === 'sealed' ? name : `${name} ${state}`;
  const { paint, bake } = spec;
  const mono = tone === 'mono';
  const suffix: Record<LiveCodeState, string> = {
    open: '',
    closed: ' lc-closed',
    sealed: ' lc-closed lc-sealed',
    verified: ' lc-ok',
    offline: ' lc-closed lc-off',
    expired: ' lc-closed lc-exp',
    reconnecting: ' lc-rc',
  };
  const cls = `lc lc-${shape}${suffix[state]}`;
  const pal = palette(scheme, paint);
  const ink = mono ? 'currentColor' : pal.ink;
  const mk = (sh: LiveCodeShape) =>
    markNodes({
      shape: sh,
      tone,
      state,
      scheme,
      ...(paint ? { paint } : {}),
      ...(bake ? { bake } : {}),
    });
  const root: Record<string, string> = {};
  if (state !== 'reconnecting')
    root['data-k'] = mono || state === 'offline' || state === 'expired' ? '1' : '8';
  if (state === 'open' && !mono) root['data-beat'] = [...pal.stops, pal.head].join(',');
  if (form === 'mark') {
    return {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      label,
      className: cls,
      root,
      kids: mk(shape),
    };
  }
  if (form === 'lockup') {
    const mark: LiveCodeNode = {
      tag: 'g',
      a: { fill: 'none' },
      kids: mk('modules'),
    };
    const h = size;
    return {
      width: (LC_WORD_BOX.lockup / 24) * h,
      height: h,
      viewBox: `0 0 ${LC_WORD_BOX.lockup} 24`,
      label,
      className: 'lc lc-lockup',
      root: {},
      kids: [mark, wordPath(LC_WORD, ink)],
    };
  }
  const plate = mono ? 'currentColor' : pal.plate;
  const pill: LiveCodeNode = {
    tag: 'rect',
    a: {
      width: LC_WORD_BOX.pill,
      height: 24,
      rx: 12,
      fill: plate,
      ...(mono ? { fillOpacity: 0.12 } : {}),
    },
  };
  const small: LiveCodeNode = {
    tag: 'g',
    a: { transform: 'translate(6 5) scale(0.58333)', fill: 'none' },
    kids: mk('tick'),
  };
  return {
    width: (LC_WORD_BOX.pill / 24) * size,
    height: size,
    viewBox: `0 0 ${LC_WORD_BOX.pill} 24`,
    label,
    className: 'lc lc-pill',
    root: {},
    kids: [pill, small, wordPath(LC_PILL_WORD, ink)],
  };
}

const kebab = (k: string) =>
  k === 'pathLength' ? k : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const nodeString = (n: LiveCodeNode): string => {
  const attrs = Object.entries(n.a)
    .map(([k, v]) => ` ${kebab(k)}="${v}"`)
    .join('');
  return n.kids
    ? `<${n.tag}${attrs}>${n.kids.map(nodeString).join('')}</${n.tag}>`
    : `<${n.tag}${attrs}/>`;
};

/** The SVG as a standalone file, for assets/livecode. */
export function liveCodeSvgString(spec: LiveCodeSpec = {}): string {
  const s = liveCodeSvg(spec);
  const root = Object.entries(s.root)
    .map(([k, v]) => ` ${k}="${v}"`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" class="${s.className}"${root} width="${s.width}" height="${s.height}" viewBox="${s.viewBox}" fill="none" role="img" aria-label="${s.label}">${s.kids.map(nodeString).join('')}</svg>\n`;
}
