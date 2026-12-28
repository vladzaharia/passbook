import { afterEach, expect, it, vi } from 'vitest';
import type { PassportFrames } from './passport.ts';

const load = vi.hoisted(() => vi.fn());
vi.mock('./passport-engine.ts', () => ({ loadPassportEngine: load }));

class Canvas {
  width = 320;
  height = 90;
  getContext() {
    return { fillText: vi.fn(), fillRect: vi.fn(), getImageData: image };
  }
}

const image = () =>
  ({ width: 1000, height: 180, data: new Uint8ClampedArray(1000 * 180 * 4).fill(1) }) as ImageData;
const detector = (sample: string[]) => {
  const sampleLines = sample.map((rawValue) => ({ rawValue }));
  const lines = [
    'P<USAEXAMPLE<<TEST'.padEnd(44, '<'),
    'X123456785USA0002299F31010121234567891234566',
  ].map((rawValue, i) => ({
    rawValue,
    boundingBox: { x: 30, y: 36 + i * 33, width: 900, height: 25 },
  }));
  return {
    detect: vi.fn().mockResolvedValueOnce(sampleLines).mockResolvedValue(lines),
    destroy: vi.fn(),
  };
};

async function worker() {
  const post = vi.fn();
  vi.stubGlobal('OffscreenCanvas', Canvas);
  vi.stubGlobal('onmessage', undefined);
  vi.stubGlobal('postMessage', post);
  await import('./passport.worker.ts');
  const run = globalThis.onmessage;
  if (!run) throw new Error('Missing worker handler.');
  return async (data: PassportFrames | 'probe', result: unknown) => {
    post.mockClear();
    await run.call(window, new MessageEvent('message', { data }));
    expect(post).toHaveBeenCalledExactlyOnceWith(result);
  };
}

afterEach(() => {
  vi.resetModules();
  vi.unstubAllGlobals();
  load.mockReset();
});

it('withholds capture when a decoder cannot read the synthetic sample exactly', async () => {
  const send = await worker();
  for (const values of [[], [''], ['PASS<24T'], ['PASS<247', 'extra']]) {
    const engine = detector(values);
    load.mockResolvedValueOnce(engine);
    await send('probe', false);
    expect(engine.destroy).toHaveBeenCalledOnce();
  }
  load.mockRejectedValueOnce(new Error('No model'));
  await send('probe', false);
  load.mockResolvedValueOnce(null);
  await send('probe', false);
  vi.stubGlobal('OffscreenCanvas', undefined);
  await send('probe', false);
  expect(load).toHaveBeenCalledTimes(6);
});

it('uses the prepared worker once, posting matched document fields and clearing both frames', async () => {
  const send = await worker();
  for (const printed of ['2000-02-29', '2000-02-28']) {
    const engine = detector(['PASS<247']);
    load.mockResolvedValueOnce(engine);
    await send('probe', true);
    await send('probe', true);
    const frames: PassportFrames['frames'] = [image(), image()];
    await send(
      { frames, printed },
      printed === '2000-02-29'
        ? expect.objectContaining({
            kind: 'passport',
            issuingCountry: 'USA',
            birthDate: printed,
            fields: expect.any(Array),
          })
        : null,
    );
    for (const frame of frames) expect(frame.data.every((pixel) => pixel === 0)).toBe(true);
    await send({ frames: [image(), image()], printed }, null);
    expect(engine.detect).toHaveBeenCalledTimes(3);
    expect(engine.destroy).toHaveBeenCalledOnce();
  }
  expect(load).toHaveBeenCalledTimes(2);
});
