import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { observedBirthDate } from './pdf417.ts';

// The parent terminates this worker after one frame, releasing the decoder's private heap.
const capture = globalThis as unknown as {
  onmessage: (event: MessageEvent<ImageData>) => void;
  postMessage: (date: string | null) => void;
};

capture.onmessage = async ({ data }) => {
  let date: string | null = null;
  try {
    await prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith('.wasm') ? wasmUrl : prefix + path,
      },
      fireImmediately: true,
    });
    date = observedBirthDate(
      await readBarcodes(data, {
        formats: ['PDF417'],
        maxNumberOfSymbols: 2,
        tryHarder: true,
        tryRotate: true,
        tryDownscale: false,
        textMode: 'Plain',
      }),
    );
  } catch {
    date = null;
  } finally {
    data.data.fill(0);
    capture.postMessage(date);
  }
};
