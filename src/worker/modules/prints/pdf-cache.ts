import { PDF_RENDER_VERSION } from './pdf-render-version.ts';

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A Map or Set as a sorted plain list: JSON.stringify writes both as `{}`, so an edit would not show. */
function plainOf(v: unknown): unknown {
  if (v instanceof Map)
    return { map: [...v].map(([k, x]) => [String(k), x]).sort((a, b) => byText(a[0], b[0])) };
  if (v instanceof Set) return { set: [...v].map((x) => JSON.stringify(plainOf(x))).sort(byText) };
  return v;
}

/** JSON with sorted keys, so the same value always makes the same text. Maps and Sets are read in full. */
export function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, raw: unknown) => {
    const v = plainOf(raw);
    return v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => byText(a, b)))
      : v;
  });
}

/**
 * A short hash of everything that changes the PDF: the drawing's version, the design (size, ink,
 * buddy, fold, barcode), the words, the code, test mode, the print number and time, and the images
 * by name. A cached PDF is good only while this matches (and the pass is at the same version).
 */
export async function pdfFingerprint(parts: unknown): Promise<string> {
  const data = new TextEncoder().encode(canonical({ render: PDF_RENDER_VERSION, parts }));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...digest.slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
