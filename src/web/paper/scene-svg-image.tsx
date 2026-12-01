import { useEffect, useState } from 'react';
import type { SceneImage } from '../../passkit/print/scene.ts';

/** The mask runs opaque to transparent, so `fade: 'bottom'` is a gradient from the top down. */
const FADE: Record<NonNullable<SceneImage['fade']>, [number, number, number, number]> = {
  top: [0, 1, 0, 0],
  bottom: [0, 0, 0, 1],
  left: [1, 0, 0, 0],
  right: [0, 0, 1, 0],
};

function align(f: number | undefined): 'Min' | 'Mid' | 'Max' {
  if (f === undefined) return 'Mid';
  return f < 1 / 3 ? 'Min' : f > 2 / 3 ? 'Max' : 'Mid';
}

/** The part of the browser's `Image` this file uses; the worker typechecks it without the DOM lib. */
interface Loader {
  onload: (() => void) | null;
  naturalWidth: number;
  naturalHeight: number;
  src: string;
}

function useNaturalSize(src: string, wanted: boolean): { w: number; h: number } | undefined {
  const [size, setSize] = useState<{ w: number; h: number }>();
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const img = new (globalThis as unknown as { Image: new () => Loader }).Image();
    img.onload = () => {
      if (live && img.naturalWidth > 0) setSize({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = src;
    return () => {
      live = false;
    };
  }, [src, wanted]);
  return size;
}

/** `src` is the resolved image URL for `item.ref`. `id` prefixes the defs this image needs. */
export function SceneSvgImage({ item, src, id }: { item: SceneImage; src: string; id: string }) {
  const fit = item.fit === 'cover' ? 'slice' : 'meet';
  const ratio = `x${align(item.focal?.x)}Y${align(item.focal?.y)} ${fit}`;
  const [x1, y1, x2, y2] = item.fade ? FADE[item.fade] : [0, 0, 0, 0];
  const natural = useNaturalSize(src, item.fit === 'cover' && item.focal !== undefined);
  // Once the image's size is known the crop sits at the exact focal fraction, as in the PDF.
  const crop = (() => {
    if (!natural || !item.focal) return undefined;
    const k = Math.max(item.w / natural.w, item.h / natural.h);
    const [w, h] = [natural.w * k, natural.h * k];
    return { x: (item.w - w) * item.focal.x, y: (item.h - h) * item.focal.y, w, h };
  })();
  const filter = item.greyscale ? `url(#${id}f)` : undefined;
  const mask = item.fade ? `url(#${id}m)` : undefined;
  return (
    <>
      {(item.fade || item.greyscale) && (
        <defs>
          {item.greyscale && (
            <filter id={`${id}f`}>
              <feColorMatrix type="saturate" values="0" />
            </filter>
          )}
          {item.fade && (
            <>
              <linearGradient id={`${id}g`} x1={x1} y1={y1} x2={x2} y2={y2}>
                <stop offset="0" stopColor="#fff" />
                <stop offset="1" stopColor="#000" />
              </linearGradient>
              <mask
                id={`${id}m`}
                maskContentUnits="objectBoundingBox"
                x="0"
                y="0"
                width="1"
                height="1"
              >
                <rect width="1" height="1" fill={`url(#${id}g)`} />
              </mask>
            </>
          )}
        </defs>
      )}
      {crop ? (
        <svg
          x={item.x}
          y={item.y}
          width={item.w}
          height={item.h}
          overflow="hidden"
          aria-hidden="true"
        >
          <image
            href={src}
            x={crop.x}
            y={crop.y}
            width={crop.w}
            height={crop.h}
            preserveAspectRatio="none"
            opacity={item.opacity}
            filter={filter}
            mask={mask}
          />
        </svg>
      ) : (
        <image
          href={src}
          x={item.x}
          y={item.y}
          width={item.w}
          height={item.h}
          preserveAspectRatio={ratio}
          opacity={item.opacity}
          filter={filter}
          mask={mask}
        />
      )}
    </>
  );
}
