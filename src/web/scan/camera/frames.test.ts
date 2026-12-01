import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createFrames,
  createReadFilter,
  frameRegion,
  gs1CheckDigitValid,
  readsNeeded,
} from './frames.ts';
import type { CameraHit } from './protocol.ts';
import { CODE128_SINGLE_READ } from './single-read.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
describe('camera frames', () => {
  it('requires two matching reads for default 1D within 600ms and suppresses repeats', () => {
    const accept = createReadFilter();
    expect(accept('A', 'Code39', 0)).toBe(false);
    expect(accept('B', 'Code39', 100)).toBe(false);
    expect(accept('B', 'Code39', 800)).toBe(false);
    expect(accept('B', 'Code39', 900)).toBe(true);
    expect(accept('B', 'Code39', 1_000)).toBe(false);
    expect(accept('A', 'QRCode', 1_100)).toBe(true);
    expect(accept('A', 'QRCode', 1_200)).toBe(false);
    expect(accept('A', 'QRCode', 2_600)).toBe(true);
  });
  it('ships with Code 128 single-read off', () => {
    expect(CODE128_SINGLE_READ).toBe(false);
  });
  it.each([
    ['QRCode', 'x', 1],
    ['PDF417', 'x', 1],
    ['Aztec', 'x', 1],
    ['EAN-13', '4006381333931', 1],
    ['EAN-8', '96385074', 1],
    ['UPC-A', '036000291452', 1],
    ['UPC-E', '01234565', 1],
    ['ITF', '12345', 2],
    ['Code128', 'abc', 2],
    ['Code39', 'ABC', 2],
    ['Codabar', 'A123B', 2],
    ['DataBar', '0123', 2],
    ['Weird', 'x', 2],
    ['DataMatrix', 'x', 2],
    ['MicroQRCode', 'x', 2],
    ['rMQRCode', 'x', 2],
    [undefined, 'x', 2],
  ] as const)('%s needs %i read(s)', (sym, code, n) => {
    expect(readsNeeded(sym, code)).toBe(n);
  });
  it('checks the ITF-14 mod-10 digit', () => {
    expect(gs1CheckDigitValid('10614141000415')).toBe(true);
    expect(gs1CheckDigitValid('10614141000416')).toBe(false);
    expect(gs1CheckDigitValid('1061414100041a')).toBe(false);
    expect(readsNeeded('ITF', '10614141000415')).toBe(1);
    expect(readsNeeded('ITF', '10614141000416')).toBe(2);
    expect(readsNeeded('ITF', '0614141000415')).toBe(2);
  });
  it('accepts one EAN-13 read and a valid ITF-14 read, but two for a bad ITF-14', () => {
    const accept = createReadFilter();
    expect(accept('4006381333931', 'EAN-13', 0)).toBe(true);
    expect(accept('10614141000415', 'ITF', 10)).toBe(true);
    expect(accept('10614141000416', 'ITF', 20)).toBe(false);
    expect(accept('10614141000416', 'ITF', 30)).toBe(true);
  });
  it('Code 128 two-read mode by default needs a second read', () => {
    const accept = createReadFilter(false);
    expect(accept('C128', 'Code128', 0)).toBe(false);
    expect(accept('C128', 'Code128', 100)).toBe(true);
  });
  it('Code 128 single-read mode submits at once; unknown waits for the second read', () => {
    const accept = createReadFilter(true);
    expect(accept('C128', 'Code128', 0)).toBe(true);
    expect(accept.isConfirmed('C128', 'Code128')).toBe(false);
    expect(accept('C128', 'Code128', 100)).toBe(true);
    expect(accept.isConfirmed('C128', 'Code128')).toBe(true);
    expect(accept.isConfirmed('OTHER', 'Code128')).toBe(false);
    expect(accept.isConfirmed('OTHER', 'QRCode')).toBe(true);
  });
  it('a second read after 600ms does not confirm', () => {
    const accept = createReadFilter(true);
    accept('C128', 'Code128', 0);
    accept('C128', 'Code128', 700);
    expect(accept.isConfirmed('C128', 'Code128')).toBe(false);
  });
  it('passes the symbology through RawRead.format', async () => {
    const t = setup();
    t.decoder.read.mockResolvedValue({ code: '4006381333931', linear: true, symbology: 'EAN-13' });
    t.frames.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.emit).toHaveBeenCalledWith({
      method: 'camera',
      code: '4006381333931',
      format: 'ean13',
    });
    t.frames.pause();
  });
  it('includes every edge on every frame and caps resolution without a central crop', () => {
    expect(frameRegion(3840, 2160)).toEqual({
      x: 0,
      y: 0,
      w: 3840,
      h: 2160,
      width: 1280,
      height: 720,
    });
    expect(frameRegion(2160, 3840)).toEqual({
      x: 0,
      y: 0,
      w: 2160,
      h: 3840,
      width: 720,
      height: 1280,
    });
    expect(frameRegion(320, 240)).toEqual({ x: 0, y: 0, w: 320, h: 240, width: 320, height: 240 });
  });
  function setup() {
    const ctx = {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({ data: new Uint8ClampedArray(16) }) as ImageData),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      ctx as unknown as CanvasRenderingContext2D,
    );
    const video = { readyState: 2, videoWidth: 1280, videoHeight: 720 } as HTMLVideoElement;
    const decoder = {
      ready: vi.fn(() => true),
      available: vi.fn(() => true),
      close: vi.fn(),
      read: vi.fn(
        async (): Promise<CameraHit | null> => ({ code: 'A', linear: false, symbology: 'QRCode' }),
      ),
    };
    const emit = vi.fn();
    const fail = vi.fn();
    const live = vi.fn();
    const frames = createFrames(
      () => video,
      decoder,
      () => ['qr'],
      emit,
      fail,
      live,
    );
    return { frames, decoder, emit, fail, live, ctx, video };
  }
  it('decodes pixels, pauses across overlays, and resumes without parallel loops', async () => {
    const t = setup();
    t.frames.resume();
    t.frames.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.ctx.drawImage).toHaveBeenCalledWith(t.video, 0, 0, 1280, 720, 0, 0, 1280, 720);
    expect(t.emit).toHaveBeenCalledWith({ method: 'camera', code: 'A', format: 'qr' });
    expect(t.live).toHaveBeenCalledOnce();
    t.frames.pause();
    await vi.advanceTimersByTimeAsync(1000);
    expect(t.decoder.read).toHaveBeenCalledOnce();
    t.frames.resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.decoder.read).toHaveBeenCalledTimes(2);
    t.frames.slow();
    await vi.advanceTimersByTimeAsync(125);
    const n = t.decoder.read.mock.calls.length;
    await vi.advanceTimersByTimeAsync(249);
    expect(t.decoder.read).toHaveBeenCalledTimes(n);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.decoder.read).toHaveBeenCalledTimes(n + 1);
    t.frames.pause();
  });
  it('skips zero-sized frames and busy workers without throwing', async () => {
    const t = setup();
    Object.assign(t.video, { videoWidth: 0 });
    t.frames.resume();
    await vi.advanceTimersByTimeAsync(125);
    expect(t.ctx.drawImage).not.toHaveBeenCalled();
    Object.assign(t.video, { videoWidth: 1280 });
    t.decoder.available.mockReturnValue(false);
    await vi.advanceTimersByTimeAsync(125);
    expect(t.decoder.read).not.toHaveBeenCalled();
    t.frames.pause();
  });
  it('retries transient empty frames and classifies permanent capture errors', async () => {
    const t = setup();
    t.ctx.drawImage.mockImplementationOnce(() => {
      throw new DOMException('empty', 'InvalidStateError');
    });
    t.frames.resume();
    await vi.advanceTimersByTimeAsync(125);
    expect(t.emit).toHaveBeenCalledOnce();
    t.ctx.drawImage.mockImplementation(() => {
      throw new DOMException('capture denied', 'SecurityError');
    });
    await vi.advanceTimersByTimeAsync(125);
    expect(t.fail).toHaveBeenCalledOnce();
    t.frames.pause();
  });
  it('discards a frame decoded after pause', async () => {
    const t = setup();
    let resolve: ((v: CameraHit) => void) | undefined;
    t.decoder.read.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        }),
    );
    t.frames.resume();
    t.frames.pause();
    resolve?.({ code: 'late', linear: false, symbology: 'QRCode' });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.emit).not.toHaveBeenCalled();
  });
  it('fails if video never supplies a frame, instead of claiming it is live', async () => {
    const t = setup();
    Object.assign(t.video, { videoWidth: 0 });
    t.frames.resume();
    await vi.advanceTimersByTimeAsync(8_125);
    expect(t.live).not.toHaveBeenCalled();
    expect(t.fail).toHaveBeenCalledOnce();
    t.frames.pause();
  });
  it('classifies a missing canvas context as unavailable', () => {
    const t = setup();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const frames = createFrames(
      () => t.video,
      t.decoder,
      () => ['qr'],
      t.emit,
      t.fail,
      t.live,
    );
    frames.resume();
    expect(t.fail).toHaveBeenCalledOnce();
    expect(t.live).not.toHaveBeenCalled();
    frames.pause();
  });
});
