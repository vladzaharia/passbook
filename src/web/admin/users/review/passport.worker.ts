import type { DocumentRead } from './document-read.ts';
import { type PassportFrames, readPassportDocument } from './passport.ts';
import { loadPassportEngine, type PassportEngine } from './passport-engine.ts';

const capture = globalThis as unknown as {
  onmessage: (event: MessageEvent<PassportFrames | 'probe'>) => void;
  postMessage: (result: DocumentRead | null | boolean) => void;
};

let engine: PassportEngine | null = null;

// A decoder may find line boxes but return no text. Require an exact read before opening the camera.
async function prepare() {
  let loaded: PassportEngine | null = null;
  try {
    if (typeof OffscreenCanvas === 'undefined') return false;
    const canvas = new OffscreenCanvas(320, 90);
    const context = canvas.getContext('2d');
    if (!context) return false;
    const sample = 'PASS<247';
    context.fillStyle = 'white';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.font = '44px monospace';
    context.fillStyle = 'black';
    context.fillText(sample, 32, 60);
    loaded = await loadPassportEngine();
    if (!loaded) return false;
    const lines = await loaded.detect(context.getImageData(0, 0, canvas.width, canvas.height));
    if (lines.length !== 1 || lines[0]?.rawValue !== sample) return false;
    engine = loaded;
    return true;
  } catch {
    return false;
  } finally {
    if (loaded !== engine) loaded?.destroy();
  }
}

capture.onmessage = async ({ data }) => {
  if (data === 'probe') {
    capture.postMessage(engine !== null || (await prepare()));
    return;
  }
  // A capture consumes the prepared engine, even on failure. The parent terminates this worker.
  const current = engine;
  engine = null;
  try {
    capture.postMessage(await readPassportDocument(data, current));
  } finally {
    current?.destroy();
  }
};
