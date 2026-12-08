import { describe, expect, it } from 'vitest';
import { isAnimatedImage, sniffMime } from './sniff.ts';
import { jpegLike, pngLike, text, webp } from './test-fakes.ts';

describe('sniffMime', () => {
  it('reads JPEG, PNG and WebP by magic bytes', () => {
    expect(sniffMime(jpegLike())).toBe('image/jpeg');
    expect(sniffMime(pngLike(false))).toBe('image/png');
    expect(sniffMime(webp({}))).toBe('image/webp');
  });

  it('reads anything else as null', () => {
    expect(sniffMime(text('<svg></svg>'))).toBeNull();
    expect(sniffMime(new Uint8Array())).toBeNull();
    expect(sniffMime(new Uint8Array([0xff, 0xd8]))).toBeNull();
  });
});

describe('isAnimatedImage', () => {
  it('finds acTL before the first IDAT only', () => {
    expect(isAnimatedImage(pngLike(true), 'image/png')).toBe(true);
    expect(isAnimatedImage(pngLike(false), 'image/png')).toBe(false);
  });

  it('does not throw on a PNG cut mid-chunk', () => {
    expect(isAnimatedImage(pngLike(false).subarray(0, 30), 'image/png')).toBe(false);
  });

  it('reads WebP animation flag and chunks, and an unreadable WebP as not animated', () => {
    expect(isAnimatedImage(webp({ flags: 0x02 }), 'image/webp')).toBe(true);
    expect(isAnimatedImage(webp({ extra: ['ANIM'] }), 'image/webp')).toBe(true);
    expect(isAnimatedImage(webp({}).subarray(0, 20), 'image/webp')).toBe(false);
  });
});
