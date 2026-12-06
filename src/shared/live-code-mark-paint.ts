// LiveCode mark types, geometry and Foil Run paint; the node builder is live-code-mark.ts.

export type LiveCodeTone = 'foil' | 'mono' | 'brand';
export type LiveCodeState =
  | 'open'
  | 'closed'
  | 'sealed'
  | 'verified'
  | 'offline'
  | 'reconnecting'
  | 'expired';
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
  clock: { tick: 'M12 8V12l3 2', modules: 'M12 8.2V12l2.8 1.8' },
  openDash: '9.85 90.15',
  closedDash: '13.1 86.9',
  reconnecting: [12, 6, 16, 9],
  offline: { light: '#6B7280', dark: '#9CA3AF' },
  caution: { light: '#B45309', dark: '#F2B441' },
} as const;
export const RING = LIVE_CODE_GEOMETRY.ring;
export const OPEN_OFFSETS = [-12.25, -21.5, -30.75, -40, -49.25, -58.5, -3, -67.75];
export const OPEN_O = [0.665, 0.573, 0.48, 0.388, 0.295, 0.203, 0.758, 0.11];
export const CLOSED_OFFSETS = [17, 4.5, -8, -20.5, -33, -45.5, -58, -70.5];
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

export interface Palette {
  open: string[];
  closed: string[];
  stops: readonly string[];
  head: string;
  ink: string;
  plate: string;
}
export function palette(scheme: LiveCodeScheme, paint?: LiveCodePaint): Palette {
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
