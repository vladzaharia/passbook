import type { ScreenArtImages } from './ports.ts';

const stream = (bytes: Uint8Array): ReadableStream<Uint8Array> =>
  new Response(bytes as BufferSource).body as ReadableStream<Uint8Array>;

const collect = async (result: { image(): ReadableStream<Uint8Array> }) =>
  new Uint8Array(await new Response(result.image()).arrayBuffer());

/** The Images binding as the art store uses it; its errors pass through for the pipeline to classify. */
export function screenArtImages(images: ImagesBinding | undefined): ScreenArtImages | undefined {
  if (!images) return undefined;
  return {
    async info(bytes) {
      const result = await images.info(stream(bytes));
      if (!('width' in result))
        throw Object.assign(new Error('Not a raster image.'), { code: 9412 });
      return { width: result.width, height: result.height, format: result.format };
    },
    async toWebp(bytes, { maxSide, quality }) {
      const out = await images
        .input(stream(bytes))
        .transform({ width: maxSide, height: maxSide, fit: 'scale-down' })
        .output({ format: 'image/webp', quality });
      return collect(out);
    },
    async toPng(bytes, { maxSide }) {
      const out = await images
        .input(stream(bytes))
        .transform({ width: maxSide, height: maxSide, fit: 'scale-down' })
        .output({ format: 'image/png' });
      return collect(out);
    },
  };
}
