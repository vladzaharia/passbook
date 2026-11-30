import type { SceneImage } from '../../passkit/print/scene.ts';

const FADE: Record<NonNullable<SceneImage['fade']>, [number, number, number, number]> = {
  top: [0, 0, 0, 1],
  bottom: [0, 1, 0, 0],
  left: [0, 0, 1, 0],
  right: [1, 0, 0, 0],
};

function align(f: number | undefined): 'Min' | 'Mid' | 'Max' {
  if (f === undefined) return 'Mid';
  return f < 1 / 3 ? 'Min' : f > 2 / 3 ? 'Max' : 'Mid';
}

/** `src` is the resolved image URL for `item.ref`. `id` prefixes the defs this image needs. */
export function SceneSvgImage({ item, src, id }: { item: SceneImage; src: string; id: string }) {
  const fit = item.fit === 'cover' ? 'slice' : 'meet';
  const ratio = `x${align(item.focal?.x)}Y${align(item.focal?.y)} ${fit}`;
  const [x1, y1, x2, y2] = item.fade ? FADE[item.fade] : [0, 0, 0, 0];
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
      <image
        href={src}
        x={item.x}
        y={item.y}
        width={item.w}
        height={item.h}
        preserveAspectRatio={ratio}
        opacity={item.opacity}
        filter={item.greyscale ? `url(#${id}f)` : undefined}
        mask={item.fade ? `url(#${id}m)` : undefined}
      />
    </>
  );
}
