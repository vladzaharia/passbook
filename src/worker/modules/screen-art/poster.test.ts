import { describe, expect, it } from 'vitest';
import { createLogger } from '../../platform/log.ts';
import { processPoster } from './poster.ts';
import { fakeImages, jpegLike, pngLike, text, webp } from './test-fakes.ts';

const log = createLogger({}, { sink: () => {} });
const CLEAN = webp({ width: 2560, height: 1440 });

async function code(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

describe('processPoster', () => {
  it('stores a clean WebP with the parsed sides', async () => {
    const { images, calls } = fakeImages({ out: CLEAN });
    const result = await processPoster(jpegLike(), images, log);
    expect(result).toMatchObject({ width: 2560, height: 1440 });
    expect(calls.toWebp).toEqual([82]);
  });

  it.each([
    ['SVG', text('<svg xmlns="http://www.w3.org/2000/svg"></svg>')],
    ['HTML', text('<!doctype html><html></html>')],
    ['empty', new Uint8Array()],
  ])('refuses %s before the binding', async (_name, bytes) => {
    const { images, calls } = fakeImages({ out: CLEAN });
    expect(await code(processPoster(bytes, images, log))).toBe('IMAGE_FORMAT');
    expect(calls.info).toBe(0);
    expect(calls.toWebp).toEqual([]);
  });

  it('refuses an animated WebP (flag, ANIM, ANMF) before the binding', async () => {
    for (const bytes of [
      webp({ flags: 0x02 }),
      webp({ extra: ['ANIM'] }),
      webp({ flags: 0, extra: ['ANMF'] }),
    ]) {
      const { images, calls } = fakeImages({ out: CLEAN });
      expect(await code(processPoster(bytes, images, log))).toBe('IMAGE_ANIMATED');
      expect(calls.info).toBe(0);
    }
  });

  it('refuses a truncated or padded WebP as invalid, not animated', async () => {
    const whole = webp({});
    const padded = new Uint8Array([...whole, 0, 0, 0, 0]);
    for (const bytes of [whole.subarray(0, whole.length - 4), whole.subarray(0, 14), padded]) {
      const { images, calls } = fakeImages({ out: CLEAN });
      expect(await code(processPoster(bytes, images, log))).toBe('IMAGE_INVALID');
      expect(calls.info).toBe(0);
    }
  });

  it('logs a binding outage as an error with a stable code', async () => {
    const lines: { level?: string; code?: string }[] = [];
    const sink = createLogger({}, { sink: (line: unknown) => lines.push(line as never) });
    const { images } = fakeImages({ info: Object.assign(new Error('down'), { code: 7000 }) });
    expect(await code(processPoster(jpegLike(), images, sink))).toBe('SCREEN_ART_UNAVAILABLE');
    expect(JSON.stringify(lines)).toContain('SCREEN_ART_BINDING_FAILED');
  });

  it('refuses an APNG before the binding, and accepts a still PNG', async () => {
    const first = fakeImages({
      out: CLEAN,
      info: { width: 1920, height: 1080, format: 'image/png' },
    });
    expect(await code(processPoster(pngLike(true), first.images, log))).toBe('IMAGE_ANIMATED');
    expect(first.calls.info).toBe(0);
    const still = fakeImages({
      out: CLEAN,
      info: { width: 1920, height: 1080, format: 'image/png' },
    });
    expect((await processPoster(pngLike(false), still.images, log)).width).toBe(2560);
  });

  it('refuses when the binding reports an animation or another format', async () => {
    const animated = fakeImages({
      info: { width: 1920, height: 1080, format: 'image/jpeg', animated: true },
    });
    expect(await code(processPoster(jpegLike(), animated.images, log))).toBe('IMAGE_ANIMATED');
    const other = fakeImages({ info: { width: 1920, height: 1080, format: 'image/png' } });
    expect(await code(processPoster(jpegLike(), other.images, log))).toBe('IMAGE_INVALID');
  });

  it.each([
    [{ width: 1000, height: 600 }, 'IMAGE_SIZE'],
    [{ width: 9000, height: 5000 }, 'IMAGE_SIZE'],
    [{ width: 7000, height: 7000 }, 'IMAGE_SIZE'],
    [{ width: 4000, height: 1000 }, 'IMAGE_ASPECT'],
  ])('checks the sides %j', async (size, expected) => {
    const { images, calls } = fakeImages({ info: { ...size, format: 'image/jpeg' } });
    expect(await code(processPoster(jpegLike(), images, log))).toBe(expected);
    expect(calls.toWebp).toEqual([]);
  });

  it('refuses output that carries EXIF, XMP or an animation', async () => {
    for (const out of [
      webp({ flags: 0x08 }),
      webp({ flags: 0x04 }),
      webp({ flags: 0x02 }),
      webp({ flags: 0, extra: ['EXIF'] }),
      webp({ flags: 0, extra: ['XMP '] }),
      webp({ flags: 0, extra: ['ANIM'] }),
    ]) {
      const { images } = fakeImages({ out });
      expect(await code(processPoster(jpegLike(), images, log))).toBe('IMAGE_INVALID');
    }
  });

  it('refuses output with a chunk outside the still-image set', async () => {
    const { images } = fakeImages({ out: webp({ flags: 0, extra: ['JUNK'] }) });
    expect(await code(processPoster(jpegLike(), images, log))).toBe('IMAGE_INVALID');
    const ok = fakeImages({ out: webp({ flags: 0, extra: ['ICCP'] }) });
    expect((await processPoster(jpegLike(), ok.images, log)).width).toBe(1920);
  });

  it('refuses when the file header and the binding disagree on the sides', async () => {
    const png = fakeImages({
      info: { width: 3000, height: 2000, format: 'image/png' },
      out: CLEAN,
    });
    expect(await code(processPoster(pngLike(false), png.images, log))).toBe('IMAGE_INVALID');
    expect(png.calls.toWebp).toEqual([]);
    const web = fakeImages({
      info: { width: 3000, height: 2000, format: 'image/webp' },
      out: CLEAN,
    });
    expect(await code(processPoster(webp({}), web.images, log))).toBe('IMAGE_INVALID');
    const same = fakeImages({
      info: { width: 4000, height: 3000, format: 'image/png' },
      out: CLEAN,
    });
    expect((await processPoster(pngLike(false, 4000, 3000), same.images, log)).width).toBe(2560);
  });

  it('refuses output that is not a WebP, or is larger than the stored side', async () => {
    for (const out of [
      jpegLike(),
      webp({ width: 2561, height: 1440 }),
      new Uint8Array([1, 2, 3]),
    ]) {
      const { images } = fakeImages({ out });
      expect(await code(processPoster(jpegLike(), images, log))).toBe('IMAGE_INVALID');
    }
  });

  it('retries once at q70 when over the stored size, then refuses', async () => {
    const big = webp({ pad: Math.round(1.6 * 1024 * 1024) });
    const retried = fakeImages({ out: (quality) => (quality === 82 ? big : CLEAN) });
    await processPoster(jpegLike(), retried.images, log);
    expect(retried.calls.toWebp).toEqual([82, 70]);
    const never = fakeImages({ out: big });
    expect(await code(processPoster(jpegLike(), never.images, log))).toBe('IMAGE_BYTES');
    expect(never.calls.toWebp).toEqual([82, 70]);
  });

  it('maps binding errors 9412 and 9520 to IMAGE_INVALID, others to 503 and a log code', async () => {
    for (const bindingCode of [9412, 9520]) {
      const { images } = fakeImages({
        info: Object.assign(new Error('bad'), { code: bindingCode }),
      });
      expect(await code(processPoster(jpegLike(), images, log))).toBe('IMAGE_INVALID');
    }
    const lines: string[] = [];
    const logged = createLogger({}, { sink: (line) => lines.push(line) });
    const outage = fakeImages({ outError: Object.assign(new Error('limit'), { code: 9422 }) });
    const error = await processPoster(jpegLike(), outage.images, logged).catch((e) => e);
    expect(error).toMatchObject({ code: 'SCREEN_ART_UNAVAILABLE', status: 503 });
    expect(lines.join('')).toContain('screen_art.binding_failed');
    const infoDown = fakeImages({ info: new Error('boom') });
    expect(await code(processPoster(jpegLike(), infoDown.images, log))).toBe(
      'SCREEN_ART_UNAVAILABLE',
    );
  });
});
