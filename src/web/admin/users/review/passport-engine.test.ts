import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadPassportEngine } from './passport-engine.ts';

const api = vi.hoisted(() => ({
  supported: vi.fn(() => true),
  start: vi.fn(),
  loadModel: vi.fn(),
  setVariable: vi.fn(),
  loadImage: vi.fn(),
  getTextBoxes: vi.fn(),
  clearImage: vi.fn(),
  destroy: vi.fn(),
}));

vi.mock('tesseract-wasm', () => ({
  createOCREngine: api.start,
  supportsFastBuild: api.supported,
}));

const download = () => {
  const request = vi.fn(
    async (_url: string, _init: RequestInit) => new Response(new Uint8Array([1])),
  );
  vi.stubGlobal('fetch', request);
  api.start.mockResolvedValue(api);
  return request;
};

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('local passport recognition', () => {
  it('loads only the pinned engine and model, with no credentials or referrals', async () => {
    const request = download();
    const reader = await loadPassportEngine();
    expect(request).toHaveBeenCalledTimes(2);
    for (const [url, options] of request.mock.calls) {
      expect(url).toMatch(/(?:tesseract-core\.wasm|ocrb-int\.traineddata)/);
      expect(options).toEqual({
        mode: 'same-origin',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'error',
        integrity: expect.stringMatching(/^sha256-[A-Za-z0-9+/]{43}=$/),
      });
    }
    expect(api.start).toHaveBeenCalledWith({ wasmBinary: expect.any(ArrayBuffer) });
    expect(api.loadModel).toHaveBeenCalledOnce();
    expect(api.setVariable).toHaveBeenCalledWith(
      'tessedit_char_whitelist',
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<',
    );
    const rect = { left: 12, top: 13, right: 52, bottom: 27 };
    api.getTextBoxes.mockReturnValueOnce([
      { text: ' SAMPLE <\n', rect },
      { text: 'A<0', rect },
    ]);
    const input = { data: new Uint8ClampedArray(4) } as ImageData;
    expect(await reader?.detect(input)).toEqual([
      { rawValue: ' SAMPLE <', boundingBox: { x: 12, y: 13, width: 40, height: 14 } },
      { rawValue: 'A<0', boundingBox: { x: 12, y: 13, width: 40, height: 14 } },
    ]);
    expect(api.clearImage).toHaveBeenCalledOnce();
    api.getTextBoxes.mockImplementationOnce(() => {
      throw new Error('Interrupted');
    });
    await expect(reader?.detect(input)).rejects.toThrow('Interrupted');
    expect(api.clearImage).toHaveBeenCalledTimes(2);
    expect(request).toHaveBeenCalledTimes(2);
    reader?.destroy();
    expect(api.destroy).toHaveBeenCalledOnce();
  });

  it('declines unsupported hardware before requesting assets', async () => {
    const request = download();
    api.supported.mockReturnValueOnce(false);
    expect(await loadPassportEngine()).toBeNull();
    expect(request).not.toHaveBeenCalled();
  });

  it('does not start after failed asset delivery and destroys an unusable model', async () => {
    const request = download();
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(loadPassportEngine()).rejects.toThrow('unavailable');
    expect(api.start).not.toHaveBeenCalled();
    request.mockRejectedValueOnce(new TypeError('Integrity check failed'));
    await expect(loadPassportEngine()).rejects.toThrow('Integrity check failed');
    expect(api.start).not.toHaveBeenCalled();
    api.loadModel.mockImplementationOnce(() => {
      throw new Error('Missing model');
    });
    await expect(loadPassportEngine()).rejects.toThrow('Missing model');
    expect(api.destroy).toHaveBeenCalledOnce();
  });
});
