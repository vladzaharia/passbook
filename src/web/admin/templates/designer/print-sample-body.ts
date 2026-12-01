import { formatOf, isCard } from '@/passkit/print/schema-base.ts';
import type { BackBlock } from '@/passkit/template/paper-extras.ts';
import type { PaperSize } from '@/passkit/template/paper-sizes.ts';
import type { PrintDesignPreview } from '@/shared/contracts/print-designs.ts';
import type { PrintLook } from './print-look.ts';

/** A block as the print flows it: its title, then its text or fields. */
const backText = (b: BackBlock): string => {
  const body = 'fields' in b ? b.fields.join(' ') : b.text;
  return b.title ? `${b.title}: ${body}` : body;
};

/** The preview route's request for what the draft shows now: design, size, faces, options, colours and ink. */
export function sampleBody(
  design: string,
  size: PaperSize,
  look: PrintLook,
  back: readonly BackBlock[] = [],
): PrintDesignPreview {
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
    ...(look.edits.size > 0 ? { edits: Object.fromEntries(look.edits) } : {}),
    ...(Object.keys(look.fields).length > 0
      ? {
          fields: Object.fromEntries(
            Object.entries(look.fields).map(([k, v]) => [k, typeof v === 'string' ? v : [...v]]),
          ),
        }
      : {}),
    ...(back.length > 0 ? { back: back.map(backText) } : {}),
  };
}
