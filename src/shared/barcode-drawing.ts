/** Plain-data barcode drawings, shared by the Worker and the browser. */

/** The encoders are large: the browser loads them on demand, the Worker registers them up front. */
export type ToSvg = (options: Record<string, unknown>) => string;

export interface BarcodeDrawing {
  viewBox: string;
  paths: { d: string; strokeWidth?: string; fillRule?: string }[];
}

/** Read bwip-js output into plain data so the SVG renders without innerHTML. */
export function parseBarcodeSvg(svg: string): BarcodeDrawing | undefined {
  const vb = /viewBox="(\d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)? \d+(?:\.\d+)?)"/.exec(svg);
  if (!vb) return undefined;
  const paths: BarcodeDrawing['paths'] = [];
  for (const m of svg.matchAll(/<path\b([^>]*?)\/>/g)) {
    const attrs = m[1] ?? '';
    const d = /\sd="([MLHVZmlhvz0-9.\s-]+)"/.exec(attrs)?.[1];
    if (!d) continue;
    paths.push({
      d,
      ...(/\sstroke-width="(\d+(?:\.\d+)?)"/.test(attrs)
        ? { strokeWidth: /\sstroke-width="(\d+(?:\.\d+)?)"/.exec(attrs)?.[1] as string }
        : {}),
      ...(/fill-rule="evenodd"/.test(attrs) ? { fillRule: 'evenodd' } : {}),
    });
  }
  return paths.length ? { viewBox: vb[1] as string, paths } : undefined;
}
