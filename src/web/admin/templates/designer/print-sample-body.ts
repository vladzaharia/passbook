import { formatOf, isCard } from '@/passkit/print/schema-base.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignPreview } from '@/shared/contracts/print-designs.ts';
import type { PrintLook } from './print-look.ts';

/** The preview route's request for what the draft shows now: design, size, faces, options, colours and ink. */
export function sampleBody(design: string, size: PaperSize, look: PrintLook): PrintDesignPreview {
  const { custom, brand, pass } = look.colours;
  const pick = custom ?? null;
  const base = brand ?? pass;
  return {
    design,
    size,
    ...(isCard(formatOf(size)) ? { faces: look.faces } : {}),
    ...(Object.keys(look.options).length > 0 ? { options: look.options } : {}),
    palette: {
      bg: pick?.bg ?? base.bg,
      fg: pick?.fg ?? base.fg,
      accent: pick?.accent ?? base.label,
    },
    ...(look.ink === 'mono' ? { mono: true } : {}),
  };
}
