import { describe, expect, it } from 'vitest';
import { createLogger } from '../../platform/log.ts';
import { processMark, rebuildPng } from './mark.ts';
import { crcChunk, fakeImages, realPng } from './test-fakes.ts';

const log = createLogger({}, { sink: () => {} });
const text = (s: string) => [...s].map((ch) => ch.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

async function code(promise: Promise<unknown>): Promise<string | undefined> {
  return promise.then(
    () => undefined,
    (e: { code?: string }) => e.code,
  );
}
const OUT = realPng({ width: 512, height: 512 });
/** The binding as it answers for `png`: same size in, `OUT` out. */
const binding = (png: Uint8Array, out: Uint8Array = OUT) => {
  const width = (png[18] as number) * 256 + (png[19] as number);
  const height = (png[22] as number) * 256 + (png[23] as number);
  return fakeImages({ info: { width, height, format: 'image/png' }, out }).images;
};
const run = (png: Uint8Array, out?: Uint8Array) => processMark(png, binding(png, out), log);

describe('rebuildPng', () => {
  it('drops bytes after IEND and unknown chunks', () => {
    const png = realPng({ extra: [crcChunk('tEXt', text('note'))] });
    const tail = new Uint8Array([...png, ...text('PK\u0003\u0004<html>')]);
    expect(rebuildPng(tail).bytes).toEqual(realPng());
  });
  it('refuses a second IHDR', () => {
    const png = realPng({ extra: [crcChunk('IHDR', [...be32(8), ...be32(8), 8, 6, 0, 0, 0])] });
    expect(() => rebuildPng(png)).toThrow();
  });
});

describe('processMark', () => {
  it('stores the re-checked output of the binding', async () => {
    const done = await run(realPng({ width: 300, height: 200 }));
    expect(done).toMatchObject({ width: 512, height: 512 });
    expect(done.bytes).toEqual(OUT);
  });
  it('refuses an opaque image, an animated one and a corrupt one', async () => {
    expect(await code(processMark(realPng({ colorType: 2 })))).toBe('IMAGE_NO_ALPHA');
    const animated = realPng({ extra: [crcChunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0])] });
    expect(await code(run(animated))).toBe('IMAGE_ANIMATED');
    const bad = realPng();
    bad[40] = (bad[40] as number) ^ 255;
    expect(await code(run(bad))).toBe('IMAGE_INVALID');
  });
  it('refuses a size or ratio outside the limits and accepts 2048 by 2048', async () => {
    expect(await code(run(realPng({ width: 64, height: 64 })))).toBe('IMAGE_SIZE');
    expect(await code(run(realPng({ width: 2049, height: 256 })))).toBe('IMAGE_SIZE');
    expect(await code(run(realPng({ width: 1024, height: 256 })))).toBe('IMAGE_ASPECT');
    expect(await code(run(realPng({ width: 2048, height: 2048 })))).toBe(undefined);
  });
  it('refuses a non-PNG body', async () => {
    expect(await code(run(new Uint8Array([1, 2, 3])))).toBe('IMAGE_FORMAT');
  });
  it('reads a binding error as an unreadable image', async () => {
    const { images } = fakeImages({ info: Object.assign(new Error('x'), { code: 9412 }) });
    expect(await code(processMark(realPng(), images, log))).toBe('IMAGE_INVALID');
  });
  it('refuses an output that fails the checks', async () => {
    expect(await code(run(realPng(), realPng({ colorType: 2 })))).toBe('IMAGE_INVALID');
  });
});
