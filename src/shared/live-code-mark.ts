// The LiveCode mark as plain shape nodes: one source for the kit component, the SSR twin and
// tools/build-livecode-mark.ts (which writes assets/livecode/*.svg). The outlined wordmark paths
// come from src/generated/live-code-mark.ts. State colours are the shared tokens, used as given.

import { LC_PILL_WORD, LC_WORD, LC_WORD_BOX } from '../generated/live-code-mark.ts';
import { LIVE_CODE_COPY } from './copy/live-code.ts';

export type LiveCodeTone = 'foil' | 'mono' | 'brand';
export type LiveCodeState = 'open' | 'closed' | 'verified' | 'offline' | 'reconnecting';
export type LiveCodeScheme = 'light' | 'dark';
export type LiveCodeShape = 'tick' | 'modules';
export type LiveCodeForm = 'mark' | 'lockup' | 'pill';

/** Foil Run's paint: three ring stops (start, middle, end of the lap) and the head. */
export interface LiveCodePaint {
  stops: readonly [string, string, string];
  head: string;
}

export interface LiveCodeNode {
  tag: 'g' | 'path' | 'rect';
  /** Attributes: camelCase for SVG presentation ones, `class`, `style` and `data-*` as written. */
  a: Record<string, string | number>;
  kids?: LiveCodeNode[];
}
export interface LiveCodeSpec {
  form?: LiveCodeForm;
  tone?: LiveCodeTone;
  state?: LiveCodeState;
  scheme?: LiveCodeScheme;
  /** Pixel height of the mark; the lockup and pill keep their 24 unit proportions. */
  size?: number;
  /** Brand tone: replaces the Foil Run stops and head. */
  paint?: LiveCodePaint;
  /** Standalone files: concrete colours instead of the shared state tokens. */
  bake?: boolean;
}

/** Tick below this size, Modules from it up. */
export const LIVE_CODE_TICK_BELOW = 16;
export const liveCodeShape = (size: number): LiveCodeShape =>
  size < LIVE_CODE_TICK_BELOW ? 'tick' : 'modules';

export const LIVE_CODE_GEOMETRY = {
  ring: 'M7.5 2.5H16.5A5 5 0 0 1 21.5 7.5V16.5A5 5 0 0 1 16.5 21.5H7.5A5 5 0 0 1 2.5 16.5V7.5A5 5 0 0 1 7.5 2.5Z',
  check: {
    tick: { d: 'M7.6 12.4L10.6 15.4L16.4 8.9', strokeWidth: 2.6 },
    modules: { d: 'M7.4 12.3L10.6 15.5L16.6 8.8', strokeWidth: 2.1 },
  },
  dots: 'M8.6 12h.01M12 12h.01M15.4 12h.01',
  openDash: '9.85 90.15',
  closedDash: '13.1 86.9',
  reconnecting: [12, 6, 16, 9],
  offline: { light: '#6B7280', dark: '#9CA3AF' },
} as const;
const RING = LIVE_CODE_GEOMETRY.ring;
const OPEN_OFFSETS = [-12.25, -21.5, -30.75, -40, -49.25, -58.5, -3, -67.75];
const OPEN_O = [0.665, 0.573, 0.48, 0.388, 0.295, 0.203, 0.758, 0.11];
const CLOSED_OFFSETS = [17, 4.5, -8, -20.5, -33, -45.5, -58, -70.5];
/** Open stops in drawing order (six butt tails, then the lead and the tail), closed stops in lap order. */
const FOIL = {
  light: {
    open: ['#653CFF', '#4F48FF', '#3A55FF', '#2865EE', '#1B79CD', '#0D8CAB', '#7A2FFF', '#00A08A'],
    closed: [
      '#7A2FFF',
      '#653CFF',
      '#4F48FF',
      '#3A55FF',
      '#2865EE',
      '#1B79CD',
      '#0D8CAB',
      '#00A08A',
    ],
    stops: ['#7A2FFF', '#2F5BFF', '#00A08A'],
    head: '#E07800',
    ink: '#060912',
    plate: '#ECEEFB',
  },
  dark: {
    open: ['#8F85FF', '#7A88FF', '#668AFF', '#5598F7', '#48B2E7', '#3BCCD8', '#A383FF', '#2EE6C8'],
    closed: [
      '#A383FF',
      '#8F85FF',
      '#7A88FF',
      '#668AFF',
      '#5598F7',
      '#48B2E7',
      '#3BCCD8',
      '#2EE6C8',
    ],
    stops: ['#A383FF', '#5C8BFF', '#2EE6C8'],
    head: '#FFC24D',
    ink: '#FFFFFF',
    plate: '#1A1F38',
  },
} as const;

const mix = (a: string, b: string, t: number) => {
  const c = (h: string, i: number) => Number.parseInt(h.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2]
    .map((i) =>
      Math.round(c(a, i) + (c(b, i) - c(a, i)) * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
    .toUpperCase()}`;
};

interface Palette {
  open: string[];
  closed: string[];
  stops: readonly string[];
  head: string;
  ink: string;
  plate: string;
}
function palette(scheme: LiveCodeScheme, paint?: LiveCodePaint): Palette {
  const f = FOIL[scheme];
  if (!paint) return { ...f, open: [...f.open], closed: [...f.closed] };
  const [a, b, c] = paint.stops;
  const closed = Array.from({ length: 8 }, (_, i) => {
    const t = i / 7;
    return t <= 0.5 ? mix(a, b, t * 2) : mix(b, c, (t - 0.5) * 2);
  });
  const open = [...closed.slice(1, 7), closed[0] as string, closed[7] as string];
  return { ...f, stops: paint.stops, head: paint.head, open, closed };
}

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
  const off = bake
    ? mono
      ? 'currentColor'
      : LIVE_CODE_GEOMETRY.offline[scheme]
    : 'var(--lc-offline)';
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

  if (state === 'offline') {
    return [
      ringG([closedSeg(off)]),
      hidden(off),
      glyph('lc-glyph', LIVE_CODE_GEOMETRY.dots, off, check.strokeWidth),
    ];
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
  if (state === 'closed' || state === 'verified') {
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
  const label = state === 'open' || state === 'closed' ? name : `${name} ${state}`;
  const { paint, bake } = spec;
  const mono = tone === 'mono';
  const suffix: Record<LiveCodeState, string> = {
    open: '',
    closed: ' lc-closed',
    verified: ' lc-ok',
    offline: ' lc-closed lc-off',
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
  if (state !== 'reconnecting') root['data-k'] = mono || state === 'offline' ? '1' : '8';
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
