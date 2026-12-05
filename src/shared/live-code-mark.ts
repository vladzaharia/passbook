// The LiveCode mark as plain shape nodes: one source for the kit component, the SSR twin and
// tools/build-livecode-mark.ts (which writes assets/livecode/*.svg). The outlined wordmark paths
// come from src/generated/live-code-mark.ts. State colours are the shared tokens, used as given.
import { LIVE_CODE_COPY } from './copy/live-code.ts';
import { LC_PILL_WORD, LC_WORD, LC_WORD_BOX } from '../generated/live-code-mark.ts';

export type LiveCodeTone = 'foil' | 'mono' | 'brand';
export type LiveCodeState = 'open' | 'closed' | 'verified' | 'offline';
export type LiveCodeScheme = 'light' | 'dark';
export type LiveCodeShape = 'tick' | 'modules';
export type LiveCodeForm = 'mark' | 'lockup' | 'pill';

export interface LiveCodeNode {
  tag: 'g' | 'path' | 'rect';
  /** camelCase attributes. */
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
}

/** Tick below this size, Modules from it up. */
export const LIVE_CODE_TICK_BELOW = 16;
export const liveCodeShape = (size: number): LiveCodeShape =>
  size < LIVE_CODE_TICK_BELOW ? 'tick' : 'modules';

const RING =
  'M7.5 2.5H16.5A5 5 0 0 1 21.5 7.5V16.5A5 5 0 0 1 16.5 21.5H7.5A5 5 0 0 1 2.5 16.5V7.5A5 5 0 0 1 7.5 2.5Z';
const CHECK = 'M7.4 12.3L10.6 15.5L16.6 8.8';
const OPEN_OFFSETS = [-12.25, -21.5, -30.75, -40, -49.25, -58.5, -3, -67.75];
const CLOSED_OFFSETS = [17, 4.5, -8, -20.5, -33, -45.5, -58, -70.5];
/** Open stops in drawing order (six butt tails, then the violet lead and the teal tail), closed stops in lap order. */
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
    head: '#FFC24D',
    ink: '#FFFFFF',
    plate: '#1A1F38',
  },
} as const;

const ringPath = (a: Record<string, string | number>): LiveCodeNode => ({
  tag: 'path',
  a: { d: RING, pathLength: 100, ...a },
});

interface Paint {
  /** One colour for everything, or the foil stops. */
  flat: string | null;
  scheme: LiveCodeScheme;
}

function ring(paint: Paint, closed: boolean, offline: boolean): LiveCodeNode[] {
  const segs: LiveCodeNode[] = [];
  if (paint.flat) {
    const stroke = paint.flat;
    segs.push(
      closed
        ? ringPath({
            stroke,
            strokeWidth: 2,
            strokeLinecap: 'butt',
            strokeDasharray: '100 0',
            strokeDashoffset: 0,
          })
        : ringPath({
            stroke,
            strokeWidth: 2,
            strokeLinecap: 'round',
            strokeDasharray: '74 26',
            strokeDashoffset: -3,
          }),
    );
    if (offline) return segs;
  } else {
    const f = FOIL[paint.scheme];
    (closed ? CLOSED_OFFSETS : OPEN_OFFSETS).forEach((off, i) =>
      segs.push(
        ringPath({
          stroke: (closed ? f.closed : f.open)[i] as string,
          strokeWidth: 2,
          strokeLinecap: closed || i < 6 ? 'butt' : 'round',
          strokeDasharray: closed ? '13.1 86.9' : '9.85 90.15',
          strokeDashoffset: off,
        }),
      ),
    );
  }
  const head = paint.flat ?? FOIL[paint.scheme].head;
  const lead = closed ? { strokeWidth: 2, strokeOpacity: 0 } : { strokeWidth: 4.4 };
  return [
    { tag: 'g', a: {}, kids: segs },
    ringPath({
      stroke: head,
      strokeLinecap: 'round',
      strokeDasharray: '0.001 99.999',
      strokeDashoffset: -83,
      ...lead,
    }),
  ];
}

const core = (shape: LiveCodeShape, fill: string): LiveCodeNode =>
  shape === 'tick'
    ? { tag: 'rect', a: { x: 8.571, y: 8.571, width: 6.857, height: 6.857, rx: 1.2, fill } }
    : {
        tag: 'g',
        a: {},
        kids: [
          [6, 6],
          [13, 6],
          [6, 13],
        ].map(([x, y]) => ({
          tag: 'rect',
          a: { x: x as number, y: y as number, width: 5, height: 5, rx: 0.9, fill },
        })),
      };

/** The ring, head and centre (or check) on the 24 unit grid. */
function markNodes(
  shape: LiveCodeShape,
  tone: LiveCodeTone,
  state: LiveCodeState,
  scheme: LiveCodeScheme,
): LiveCodeNode[] {
  const offline = state === 'offline';
  const flat = offline
    ? 'var(--lc-offline)'
    : tone === 'mono'
      ? 'currentColor'
      : tone === 'brand'
        ? 'var(--lc-brand, currentColor)'
        : null;
  const ink = flat ?? FOIL[scheme].ink;
  const closed = state === 'closed' || state === 'verified';
  const nodes = ring({ flat, scheme }, closed, offline);
  if (offline) return [nodes[0] as LiveCodeNode, core(shape, flat as string)];
  if (state === 'verified') {
    const stroke = flat ? flat : 'var(--lc-ok)';
    nodes.push({
      tag: 'path',
      a: { d: CHECK, stroke, strokeWidth: 2.1, strokeLinecap: 'round', strokeLinejoin: 'round' },
    });
  } else if (!closed) nodes.push(core(shape, ink));
  return nodes;
}

const wordPath = (d: string, fill: string): LiveCodeNode => ({ tag: 'path', a: { d, fill } });

export interface LiveCodeSvg {
  width: number;
  height: number;
  viewBox: string;
  label: string;
  className: string;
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
    state === 'verified' ? `${name} verified` : state === 'offline' ? `${name} offline` : name;
  const cls = `lc lc-${shape}${state === 'closed' ? ' lc-closed' : state === 'verified' ? ' lc-ok' : ''}`;
  const ink =
    tone === 'foil'
      ? FOIL[scheme].ink
      : tone === 'mono'
        ? 'currentColor'
        : 'var(--lc-brand, currentColor)';
  if (form === 'mark') {
    return {
      width: size,
      height: size,
      viewBox: '0 0 24 24',
      label,
      className: cls,
      kids: markNodes(shape, tone, state, scheme),
    };
  }
  if (form === 'lockup') {
    const mark: LiveCodeNode = {
      tag: 'g',
      a: { fill: 'none' },
      kids: markNodes('modules', tone, state, scheme),
    };
    const h = size;
    return {
      width: (LC_WORD_BOX.lockup / 24) * h,
      height: h,
      viewBox: `0 0 ${LC_WORD_BOX.lockup} 24`,
      label,
      className: 'lc lc-lockup',
      kids: [mark, wordPath(LC_WORD, ink)],
    };
  }
  const plate = tone === 'foil' ? FOIL[scheme].plate : 'currentColor';
  const pill: LiveCodeNode = {
    tag: 'rect',
    a: {
      width: LC_WORD_BOX.pill,
      height: 24,
      rx: 12,
      fill: plate,
      ...(tone === 'foil' ? {} : { fillOpacity: 0.12 }),
    },
  };
  const small: LiveCodeNode = {
    tag: 'g',
    a: { transform: 'translate(6 5) scale(0.58333)', fill: 'none' },
    kids: markNodes('tick', tone, state, scheme),
  };
  return {
    width: (LC_WORD_BOX.pill / 24) * size,
    height: size,
    viewBox: `0 0 ${LC_WORD_BOX.pill} 24`,
    label,
    className: 'lc lc-pill',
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
  return `<svg xmlns="http://www.w3.org/2000/svg" class="${s.className}" width="${s.width}" height="${s.height}" viewBox="${s.viewBox}" fill="none" role="img" aria-label="${s.label}">${s.kids.map(nodeString).join('')}</svg>\n`;
}
