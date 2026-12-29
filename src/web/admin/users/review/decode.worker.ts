import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import type { DocumentRead } from './document-read.ts';
import { readIdFrame } from './pdf417-frame.ts';

// The parent terminates this worker after one frame, releasing the decoder's private heap.
const capture = globalThis as unknown as {
  onmessage: (event: MessageEvent<ImageData>) => void;
  postMessage: (document: DocumentRead | null) => void;
};

capture.onmessage = async ({ data }) => {
  let observation: DocumentRead | null = null;
  try {
    await prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith('.wasm') ? wasmUrl : prefix + path,
      },
      fireImmediately: true,
    });
    observation = await readIdFrame(data, (frame) =>
      readBarcodes(frame, {
        formats: ['PDF417'],
        maxNumberOfSymbols: 2,
        tryHarder: true,
        tryRotate: true,
        returnErrors: true,
        tryDownscale: false,
        textMode: 'Plain',
      }),
    );
  } catch {
    observation = null;
  } finally {
    data.data.fill(0);
    capture.postMessage(observation);
  }
};
