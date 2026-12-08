import { LUCIDE_PICTOGRAMS, PICTOGRAM_PRINT, PICTOGRAMS } from '../../../generated/pictograms.ts';
import { ICON_PATHS } from './staff-kit-icon-data.ts';
import { ICON_PATHS_MORE } from './staff-kit-icon-data-2.ts';

export interface IconShape {
  d: string;
  fill: boolean;
}

export interface IconArt {
  /** The side of the square view box the shapes are drawn in. */
  box: number;
  shapes: readonly IconShape[];
}

/** Training icon names (`staff-training/situations.ts`) whose registry file has another name. */
const REGISTRY_NAME: Readonly<Record<string, string>> = {
  'email-no-code': 'form-email-nocode',
  card: 'form-card',
  'full-room': 'full',
  'scan-tilt': 'tilt',
  'someone-elses-pass': 'someone-elses',
  'other-org-pass': 'other-org',
  'pass-page': 'form-page',
  paper: 'form-paper',
};

/** Lucide names that are aliases of another outline. */
const LUCIDE_ALIAS: Readonly<Record<string, string>> = { 'building-2': 'building-complex' };

const PATHS = { ...ICON_PATHS, ...ICON_PATHS_MORE };

const FALLBACK = 'circle-question-mark';

function num(tag: string, attr: string): number {
  const m = new RegExp(`\\s${attr}="(-?[\\d.]+)"`).exec(tag);
  return m?.[1] ? Number(m[1]) : 0;
}

function rectPath(tag: string): string {
  const x = num(tag, 'x');
  const y = num(tag, 'y');
  const w = num(tag, 'width');
  const h = num(tag, 'height');
  const r = Math.min(num(tag, 'rx'), w / 2, h / 2);
  return `M ${x + r} ${y} h ${w - 2 * r} a ${r} ${r} 0 0 1 ${r} ${r} v ${h - 2 * r} a ${r} ${r} 0 0 1 ${-r} ${r} h ${-(w - 2 * r)} a ${r} ${r} 0 0 1 ${-r} ${-r} v ${-(h - 2 * r)} a ${r} ${r} 0 0 1 ${r} ${-r} z`;
}

function circlePath(tag: string): string {
  const cx = num(tag, 'cx');
  const cy = num(tag, 'cy');
  const r = num(tag, 'r');
  return `M ${cx - r} ${cy} a ${r} ${r} 0 1 0 ${2 * r} 0 a ${r} ${r} 0 1 0 ${-2 * r} 0 z`;
}

function parseSvg(svg: string): IconArt {
  const box = /viewBox="0 0 (\d+) \d+"/.exec(svg)?.[1];
  // Clipped hatching and halo/mark strokes only exist for the on-screen verdict marks.
  const body = svg
    .replace(/<clipPath[\s\S]*?<\/clipPath>/g, '')
    .replace(/<g clip-path[\s\S]*?<\/g>/g, '');
  const shapes: IconShape[] = [];
  for (const m of body.matchAll(/<(path|rect|circle)\b[^>]*>/g)) {
    const tag = m[0];
    if (tag.includes('var(')) continue;
    const fill = tag.includes('fill="currentColor"');
    if (m[1] === 'path') {
      const d = /\sd="([^"]+)"/.exec(tag)?.[1];
      if (d) shapes.push({ d, fill });
    } else shapes.push({ d: m[1] === 'rect' ? rectPath(tag) : circlePath(tag), fill });
  }
  return { box: Number(box ?? 24), shapes };
}

const cache = new Map<string, IconArt>();

/** The vector art of a training icon: a registry pictogram when one exists, else its lucide outline; an unknown name draws a question mark, never nothing. */
export function iconArt(name: string): IconArt {
  const hit = cache.get(name);
  if (hit) return hit;
  const reg = REGISTRY_NAME[name] ?? name;
  const printed = (PICTOGRAM_PRINT as Record<string, string>)[reg] ?? reg;
  const custom = (PICTOGRAMS as Record<string, string>)[printed];
  const lucideName = (LUCIDE_PICTOGRAMS as Record<string, string>)[name] ?? name;
  const lucide = LUCIDE_ALIAS[lucideName] ?? lucideName;
  const art: IconArt = custom
    ? parseSvg(custom)
    : {
        box: 24,
        shapes: (PATHS[lucide] ?? PATHS[FALLBACK] ?? []).map((d) => ({ d, fill: false })),
      };
  cache.set(name, art);
  return art;
}
