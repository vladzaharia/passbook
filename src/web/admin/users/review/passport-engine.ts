import { createOCREngine, supportsFastBuild } from 'tesseract-wasm';
import modelUrl from '../../../../../assets/ocr/ocrb-int.traineddata?url';
import wasmUrl from '../../../../../node_modules/tesseract-wasm/dist/tesseract-core.wasm?url';
import type { PassportDetector } from './passport.ts';

async function asset(url: string, integrity: string) {
  const response = await fetch(url, {
    mode: 'same-origin',
    credentials: 'omit',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    integrity,
  });
  if (!response.ok) throw new Error('Passport recognition unavailable.');
  return response.arrayBuffer();
}

export interface PassportEngine extends PassportDetector {
  destroy(): void;
}

/** Only the private document worker loads these public, versioned assets. See /ocr-notices.txt. */
export async function loadPassportEngine(): Promise<PassportEngine | null> {
  if (!supportsFastBuild()) return null;
  const [wasmBinary, model] = await Promise.all([
    asset(wasmUrl, 'sha256-OCLcbug9UH8r0vg7l6PdXavz6nGpg22VFgLJBUYVE34='),
    asset(modelUrl, 'sha256-gU8NhiU4JJ1BItuNQYB7CP18MRgUVd9/WWou1c5ENO4='),
  ]);
  const engine = await createOCREngine({ wasmBinary });
  try {
    engine.loadModel(model);
    engine.setVariable('tessedit_pageseg_mode', '6');
    engine.setVariable('tessedit_char_whitelist', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<');
  } catch (error) {
    engine.destroy();
    throw error;
  }
  return {
    destroy: () => engine.destroy(),
    async detect(image) {
      try {
        engine.loadImage(image);
        return engine.getTextBoxes('line').map(({ text, rect }) => ({
          // Tesseract terminates a line with LF. Leave every detected glyph unchanged.
          rawValue: text.endsWith('\n') ? text.slice(0, -1) : text,
          boundingBox: {
            x: rect.left,
            y: rect.top,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
          },
        }));
      } finally {
        engine.clearImage();
      }
    },
  };
}
