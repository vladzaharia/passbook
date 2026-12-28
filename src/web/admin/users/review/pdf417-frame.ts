import { observedBirthDate, type SymbolBytes } from './pdf417.ts';

// One full-frame retry for short PDF417 bars at common camera resolutions.
const RETRY_WIDTH = 1728;

export async function readIdFrame(
  frame: ImageData,
  read: (image: ImageData) => Promise<readonly SymbolBytes[]>,
): Promise<string | null> {
  const symbols = await read(frame);
  // Never reinterpret a damaged, unsupported or ambiguous observation as a different document.
  if (symbols.length) return observedBirthDate(symbols);
  const { width, height } = frame;
  if (width < 640 || width >= RETRY_WIDTH || typeof OffscreenCanvas === 'undefined') return null;
  const rows = Math.round((height * RETRY_WIDTH) / width);
  if (rows < 1 || rows * RETRY_WIDTH > 6_000_000) return null;
  const source = new OffscreenCanvas(width, height);
  const target = new OffscreenCanvas(RETRY_WIDTH, rows);
  let retry: ImageData | undefined;
  try {
    const input = source.getContext('2d');
    const output = target.getContext('2d');
    if (!input || !output) return null;
    input.putImageData(frame, 0, 0);
    output.imageSmoothingQuality = 'high';
    output.drawImage(source, 0, 0, RETRY_WIDTH, rows);
    retry = output.getImageData(0, 0, RETRY_WIDTH, rows);
    return observedBirthDate(await read(retry));
  } finally {
    retry?.data.fill(0);
    source.width = 0;
    target.width = 0;
  }
}
