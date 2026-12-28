import { afterEach, expect, it, vi } from 'vitest';
import { readIdFrame } from './pdf417-frame.ts';

function image(width = 1280, height = 720) {
  return { width, height, data: Uint8ClampedArray.of(5, 2, 7, 255) } as ImageData;
}
function fakeCanvas() {
  const canvases: { width: number; height: number }[] = [];
  const pixels = image(1728, 972);
  const output = {
    imageSmoothingQuality: 'low',
    putImageData: vi.fn(),
    drawImage: vi.fn(),
    getImageData: () => pixels,
  };
  class Canvas {
    width: number;
    height: number;
    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
      canvases.push(this);
    }
    getContext() {
      return output;
    }
  }
  vi.stubGlobal('OffscreenCanvas', Canvas);
  return { canvases, pixels, output };
}
function symbol(valid = true) {
  return {
    format: 'PDF417',
    isValid: valid,
    hasECI: false,
    bytes: Uint8Array.of(3, 4),
    bytesECI: Uint8Array.of(8, 9),
  };
}

afterEach(() => vi.unstubAllGlobals());

it('makes one full-frame retry at the same aspect ratio only after zero detections', async () => {
  const { canvases, pixels, output } = fakeCanvas();
  const input = image();
  const row = symbol();
  const read = vi.fn(async (frame: ImageData) => (frame === input ? [] : [row]));
  expect(await readIdFrame(input, read)).toBeNull();
  expect(read.mock.calls).toEqual([[input], [pixels]]);
  expect(output.putImageData).toHaveBeenCalledWith(input, 0, 0);
  expect(output.imageSmoothingQuality).toBe('high');
  expect(output.drawImage).toHaveBeenCalledWith(canvases[0], 0, 0, 1728, 972);
  expect(canvases).toHaveLength(2);
  expect(canvases.every((c) => c.width === 0)).toBe(true);
  expect(Array.from(pixels.data)).toEqual([0, 0, 0, 0]);
  expect(Array.from(row.bytes)).toEqual([0, 0]);
});

it('does not retry a reported error, invalid payload, ECI result or multiple symbols', async () => {
  const { canvases } = fakeCanvas();
  for (const results of [
    [symbol(false)],
    [symbol()],
    [{ ...symbol(), hasECI: true }],
    [symbol(), symbol()],
  ]) {
    const read = vi.fn(async () => results);
    expect(await readIdFrame(image(), read)).toBeNull();
    expect(read).toHaveBeenCalledOnce();
    for (const item of results) expect([...item.bytes, ...item.bytesECI]).toEqual([0, 0, 0, 0]);
  }
  expect(canvases).toHaveLength(0);
});

it('respects the pixel limits and falls back to manual entry without a canvas', async () => {
  const { canvases } = fakeCanvas();
  const read = vi.fn(async () => []);
  for (const frame of [image(639), image(1728), image(640, 3000)]) {
    expect(await readIdFrame(frame, read)).toBeNull();
  }
  vi.stubGlobal('OffscreenCanvas', undefined);
  expect(await readIdFrame(image(), read)).toBeNull();
  expect(read).toHaveBeenCalledTimes(4);
  expect(canvases).toHaveLength(0);
});

it('releases retry pixels even after a decoder failure', async () => {
  const { canvases, pixels } = fakeCanvas();
  const read = vi.fn().mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('decoder'));
  await expect(readIdFrame(image(), read)).rejects.toThrow('decoder');
  expect(Array.from(pixels.data)).toEqual([0, 0, 0, 0]);
  expect(canvases.every((c) => c.width === 0)).toBe(true);
});

it('reads a normalized 960px frame only once at the width limit', async () => {
  const { canvases, output } = fakeCanvas();
  const read = vi.fn(async () => []);
  expect(await readIdFrame(image(960, 540), read)).toBeNull();
  expect(output.drawImage).toHaveBeenCalledWith(canvases[0], 0, 0, 1728, 972);
  expect(read).toHaveBeenCalledOnce();
  expect(canvases.every((item) => item.width === 0)).toBe(true);
});

it('normalizes small frames before the first detection and stops on ambiguity', async () => {
  for (const matches of [[symbol(false)], [symbol(), symbol()]]) {
    const { canvases, pixels, output } = fakeCanvas();
    const input = image(640, 480);
    const read = vi.fn(async () => matches);
    expect(await readIdFrame(input, read)).toBeNull();
    expect(output.drawImage).toHaveBeenCalledWith(canvases[0], 0, 0, 1280, 960);
    expect(read.mock.calls).toEqual([[pixels]]);
    expect(Array.from(pixels.data)).toEqual([0, 0, 0, 0]);
    expect(canvases.every((item) => item.width === 0)).toBe(true);
    for (const row of matches) expect([...row.bytes, ...row.bytesECI]).toEqual([0, 0, 0, 0]);
  }
});

it('releases the small frame before a single bounded retry when nothing was detected', async () => {
  const { canvases, output } = fakeCanvas();
  const read = vi.fn(async () => []);
  expect(await readIdFrame(image(720, 1280), read)).toBeNull();
  expect(read).toHaveBeenCalledTimes(2);
  expect(output.drawImage).toHaveBeenNthCalledWith(1, canvases[0], 0, 0, 1440, 2560);
  expect(output.drawImage).toHaveBeenNthCalledWith(2, canvases[2], 0, 0, 1728, 3072);
  expect(canvases.every((item) => item.width === 0)).toBe(true);
});
