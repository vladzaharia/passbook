import type { CodeFormat, RawRead } from '../input/types.ts';
import type { createDecoder } from './decoder.ts';
import { CODE128_SINGLE_READ } from './single-read.ts';

const TWO_D = new Set(['QRCode', 'PDF417', 'Aztec']);
const CHECKED_1D = new Set(['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E']);
const FORMAT_OF: Record<string, CodeFormat> = {
  QRCode: 'qr',
  PDF417: 'pdf417',
  Aztec: 'aztec',
  Code128: 'code128',
  Code39: 'code39',
  Codabar: 'codabar',
  'EAN-13': 'ean13',
  ITF: 'itf',
};

/** Mod-10 (GS1) check of a numeric string whose last digit is the check digit. */
export function gs1CheckDigitValid(digits: string): boolean {
  if (!/^\d{2,}$/.test(digits)) return false;
  let sum = 0;
  for (let i = digits.length - 2, w = 3; i >= 0; i--, w = 4 - w) sum += Number(digits[i]) * w;
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/** How many equal reads a symbology needs before it may be submitted. */
export function readsNeeded(
  symbology: string | undefined,
  code: string,
  code128Single = CODE128_SINGLE_READ,
): 1 | 2 {
  if (symbology && (TWO_D.has(symbology) || CHECKED_1D.has(symbology))) return 1;
  if (symbology === 'ITF') return code.length === 14 && gs1CheckDigitValid(code) ? 1 : 2;
  if (symbology === 'Code128') return code128Single ? 1 : 2;
  return 2;
}

/** Confirm 1D codes by symbology; a single partial stripe read must never check someone in. */
export function createReadFilter(code128Single = CODE128_SINGLE_READ) {
  let candidate: { code: string; at: number } | null = null;
  let emitted: { code: string; at: number } | null = null;
  let confirmed: { code: string; at: number } | null = null;
  const accept = (code: string, symbology: string | undefined, now: number) => {
    const repeat = candidate?.code === code && now - candidate.at <= 600;
    candidate = { code, at: now };
    if (repeat) confirmed = { code, at: now };
    const stable = readsNeeded(symbology, code, code128Single) === 1 || repeat;
    // Single-read Code 128 repeats pass: the machine's own ignore window drops accepted ones, and a
    // repeat is the confirming read of a held unknown code.
    const single = code128Single && symbology === 'Code128';
    if (!stable || (!single && emitted?.code === code && now - emitted.at < 1_500)) return false;
    emitted = { code, at: now };
    return true;
  };
  /** True once the code was read twice, or needs no second read. Gates a red "unknown code". */
  accept.isConfirmed = (code: string, symbology: string | undefined) =>
    readsNeeded(symbology, code, false) === 1 || confirmed?.code === code;
  return accept;
}
/** The guide never crops decoding: every frame includes all four edges. */
export function frameRegion(width: number, height: number) {
  const scale = Math.min(1, 1280 / Math.max(width, height));
  return {
    x: 0,
    y: 0,
    w: width,
    h: height,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
export function createFrames(
  video: () => HTMLVideoElement | null,
  decoder: ReturnType<typeof createDecoder>,
  formats: () => CodeFormat[],
  emit: (read: RawRead) => void,
  failed: () => void,
  live: () => void,
) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const accept = createReadFilter();
  const openedAt = performance.now();
  let active = false;
  let epoch = 0;
  let interval = 125;
  let announced = false;
  let count = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const tick = async () => {
    if (!active) return;
    const token = epoch;
    const v = video();
    if (!ctx || (!announced && performance.now() - openedAt > 8_000)) {
      failed();
      return;
    }
    if (
      decoder.ready() &&
      v &&
      v.readyState >= 2 &&
      v.videoWidth > 0 &&
      v.videoHeight > 0 &&
      !announced
    ) {
      announced = true;
      live();
    }
    if (
      ctx &&
      v &&
      v.readyState >= 2 &&
      v.videoWidth > 0 &&
      v.videoHeight > 0 &&
      decoder.available()
    ) {
      const r = frameRegion(v.videoWidth, v.videoHeight);
      canvas.width = r.width;
      canvas.height = r.height;
      try {
        ctx.drawImage(v, r.x, r.y, r.w, r.h, 0, 0, r.width, r.height);
        count++;
        const image = ctx.getImageData(0, 0, r.width, r.height);
        const hit = await decoder.read(image, formats());
        if (
          active &&
          epoch === token &&
          hit &&
          accept(hit.code, hit.symbology, performance.now())
        ) {
          const format = hit.symbology ? FORMAT_OF[hit.symbology] : undefined;
          emit(
            format
              ? { method: 'camera', code: hit.code, format }
              : { method: 'camera', code: hit.code },
          );
        }
      } catch (error) {
        // Empty frames during a camera switch are transient; other capture errors are actionable.
        if (!(error instanceof DOMException && error.name === 'InvalidStateError')) {
          failed();
          return;
        }
      }
    }
    if (active && epoch === token) timer = setTimeout(() => void tick(), interval);
  };
  const pause = () => {
    active = false;
    epoch++;
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    pause,
    /** Frames drawn so far: a revive that sees no growth knows the stream is silent. */
    frameCount: () => count,
    /** Whether the loop is running: a paused loop draws no frames, so silence means nothing. */
    active: () => active,
    resume() {
      if (!active) {
        active = true;
        void tick();
      }
    },
    /** Whether an unknown-code answer for this read may show red yet. */
    isConfirmed: (code: string, symbology?: string) => accept.isConfirmed(code, symbology),
    slow() {
      interval = 250;
    },
  };
}
