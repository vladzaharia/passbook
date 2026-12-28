import type { DocumentRead } from './document-read.ts';
import { observedDocument, type SymbolBytes } from './pdf417.ts';

const MAX_WIDTH = 1728;
const MAX_PIXELS = 6_000_000;
type Reader = (image: ImageData) => Promise<readonly SymbolBytes[]>;

export async function readIdFrame(frame: ImageData, read: Reader): Promise<DocumentRead | null> {
  const { width, height } = frame;
  const retryRows = Math.round((height * MAX_WIDTH) / width);
  if (
    width < 640 ||
    width >= MAX_WIDTH ||
    retryRows < 1 ||
    retryRows * MAX_WIDTH > MAX_PIXELS ||
    typeof OffscreenCanvas === 'undefined'
  )
    return observedDocument(await read(frame));

  // Small frames from the Virginia calibration sheets gave false damage
  // reports. Scale the whole frame once before looking for symbols.
  const firstWidth = width < 1024 ? Math.min(width * 2, MAX_WIDTH) : width;
  const symbols =
    firstWidth === width
      ? await read(frame)
      : await scaledSymbols(frame, firstWidth, Math.round((height * firstWidth) / width), read);
  // Never reinterpret a damaged, unsupported or ambiguous observation.
  if (!symbols) return observedDocument(await read(frame));
  if (symbols.length || firstWidth === MAX_WIDTH) return observedDocument(symbols);
  const retry = await scaledSymbols(frame, MAX_WIDTH, retryRows, read);
  return retry ? observedDocument(retry) : null;
}

async function scaledSymbols(frame: ImageData, width: number, height: number, read: Reader) {
  const source = new OffscreenCanvas(frame.width, frame.height);
  const target = new OffscreenCanvas(width, height);
  let pixels: ImageData | undefined;
  try {
    const input = source.getContext('2d');
    const output = target.getContext('2d');
    if (!input || !output) return null;
    input.putImageData(frame, 0, 0);
    output.imageSmoothingQuality = 'high';
    output.drawImage(source, 0, 0, width, height);
    pixels = output.getImageData(0, 0, width, height);
    return await read(pixels);
  } finally {
    pixels?.data.fill(0);
    source.width = 0;
    target.width = 0;
  }
}
