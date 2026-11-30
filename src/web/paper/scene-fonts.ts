import type { SceneFace } from '../../passkit/print/scene.ts';

/** Same files the PDF embeds (`npm run gen` copies them to public/fonts/pdf). */
const FACES: Record<SceneFace, { family: string; weight: number }> = {
  'Rubik-Regular': { family: 'Rubik', weight: 400 },
  'Rubik-Medium': { family: 'Rubik', weight: 500 },
  'Rubik-SemiBold': { family: 'Rubik', weight: 600 },
  'Rubik-Bold': { family: 'Rubik', weight: 700 },
  'JetBrainsMono-Bold': { family: 'JetBrains Mono', weight: 700 },
  'NotoSans-Regular': { family: 'Noto Sans', weight: 400 },
  'NotoSans-Bold': { family: 'Noto Sans', weight: 700 },
};

export const PRINT_FACES = Object.keys(FACES) as SceneFace[];

/** Print-only family names, so they never meet the sheet's variable fonts. */
export function faceFamily(face: SceneFace): string {
  return `PB Print ${FACES[face].family}`;
}

export function faceWeight(face: SceneFace): number {
  return FACES[face].weight;
}

/** Kerning off: the engine's metrics are advance-only. */
export const PRINT_FONT_CSS = (Object.keys(FACES) as SceneFace[])
  .map(
    (face) =>
      `@font-face{font-family:"${faceFamily(face)}";font-weight:${faceWeight(face)};font-style:normal;font-display:block;src:url("/fonts/pdf/${face}.ttf") format("truetype")}`,
  )
  .join('')
  .concat('.pb-print-text{font-kerning:none}');
