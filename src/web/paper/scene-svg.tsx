import { type ReactNode, useId } from 'react';
import {
  isBarDrawing,
  type Scene,
  type SceneGradient,
  type SceneItem,
  type SceneStroke,
} from '../../passkit/print/scene.ts';
import type { PaperDrawing } from './drawing.ts';
import { PRINT_FONT_CSS } from './scene-fonts.ts';
import { SceneSvgImage } from './scene-svg-image.tsx';
import { SceneSvgText } from './scene-svg-text.tsx';

/** What the pen draws of a code: the PDF's scene drawing and the page's `PaperDrawing` both fit. */
export type SceneCodeDrawing = Pick<PaperDrawing, 'viewBox' | 'paths'>;

interface Ctx {
  images: Record<string, string>;
  next: () => string;
}

function strokeProps(stroke: SceneStroke | undefined) {
  return stroke ? { stroke: stroke.role, strokeWidth: stroke.width } : {};
}

/** CSS-style angle (0 = top to bottom) as a unit-box gradient vector through the centre. */
function gradientVector(angle: number) {
  const dx = Math.sin((angle * Math.PI) / 180);
  const dy = Math.cos((angle * Math.PI) / 180);
  return { x1: 0.5 - dx / 2, y1: 0.5 - dy / 2, x2: 0.5 + dx / 2, y2: 0.5 + dy / 2 };
}

function Gradient({ id, g }: { id: string; g: SceneGradient }) {
  return (
    <linearGradient id={id} {...gradientVector(g.angle)}>
      <stop offset="0" stopColor={g.from} />
      <stop offset="1" stopColor={g.to} />
    </linearGradient>
  );
}

function Items({ items, ctx }: { items: SceneItem[]; ctx: Ctx }) {
  return (
    <>
      {items.map((item, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: scene items have no id and never reorder
        <Item key={i} item={item} ctx={ctx} />
      ))}
    </>
  );
}

function Item({ item, ctx }: { item: SceneItem; ctx: Ctx }) {
  switch (item.type) {
    case 'rect': {
      const gradient = typeof item.fill === 'string' ? undefined : item.fill;
      const id = gradient ? ctx.next() : '';
      return (
        <>
          {gradient && (
            <defs>
              <Gradient id={id} g={gradient} />
            </defs>
          )}
          <rect
            x={item.x}
            y={item.y}
            width={item.w}
            height={item.h}
            rx={item.radius}
            fill={gradient ? `url(#${id})` : (item.fill as string)}
            {...strokeProps(item.stroke)}
          />
        </>
      );
    }
    case 'path':
      return (
        <path
          d={item.d}
          transform={`translate(${item.x} ${item.y})`}
          fill={item.fill ?? 'none'}
          {...strokeProps(item.stroke)}
        />
      );
    case 'image': {
      const src = ctx.images[item.ref];
      return src ? <SceneSvgImage item={item} src={src} id={ctx.next()} /> : null;
    }
    case 'text':
      return <SceneSvgText item={item} />;
    case 'code': {
      const d = item.drawing as SceneCodeDrawing;
      return (
        <svg
          x={item.x}
          y={item.y}
          width={item.w}
          height={item.h}
          viewBox={d.viewBox}
          preserveAspectRatio={isBarDrawing(d) ? 'none' : 'xMidYMid meet'}
          shapeRendering="crispEdges"
          aria-hidden="true"
          data-code-role={item.role}
        >
          {item.clear ? null : (
            <rect
              x={d.viewBox.split(' ')[0]}
              y={d.viewBox.split(' ')[1]}
              width={d.viewBox.split(' ')[2]}
              height={d.viewBox.split(' ')[3]}
              fill="#fff"
            />
          )}
          {d.paths.map((p) => (
            <path
              key={p.d}
              d={p.d}
              {...(p.strokeWidth
                ? { fill: 'none', stroke: '#000', strokeWidth: p.strokeWidth }
                : { fill: '#000', ...(p.fillRule ? { fillRule: 'evenodd' as const } : {}) })}
            />
          ))}
        </svg>
      );
    }
    case 'line':
      return (
        <line
          x1={item.x1}
          y1={item.y1}
          x2={item.x2}
          y2={item.y2}
          stroke={item.color}
          strokeWidth={item.width}
          strokeDasharray={item.dash?.join(' ')}
        />
      );
    case 'clip': {
      const id = ctx.next();
      return (
        <>
          <defs>
            <clipPath id={id}>
              <rect x={item.x} y={item.y} width={item.w} height={item.h} rx={item.radius} />
            </clipPath>
          </defs>
          <g clipPath={`url(#${id})`}>
            <Items items={item.items} ctx={ctx} />
          </g>
        </>
      );
    }
    case 'group': {
      const transform = `translate(${item.x} ${item.y})${item.rotate ? ` rotate(${item.rotate})` : ''}`;
      if (!item.repeat) {
        return (
          <g transform={transform}>
            <Items items={item.items} ctx={ctx} />
          </g>
        );
      }
      const id = ctx.next();
      const { n, dx, dy } = item.repeat;
      return (
        <g transform={transform}>
          <defs>
            <g id={id}>
              <Items items={item.items} ctx={ctx} />
            </g>
          </defs>
          {Array.from({ length: n }, (_, k) => (
            <use
              // biome-ignore lint/suspicious/noArrayIndexKey: copies are positional
              key={k}
              href={`#${id}`}
              transform={k ? `translate(${k * dx} ${k * dy})` : undefined}
            />
          ))}
        </g>
      );
    }
  }
}

/**
 * One scene page as an SVG in millimetres. Pure render, safe on the server. Set `embedFonts`
 * where a `<style>` is allowed (SSR, standalone SVG); in the SPA call `usePrintFonts` instead.
 */
export function SceneSvg({
  scene,
  page = 0,
  images = {},
  embedFonts = false,
  label,
  children,
}: {
  scene: Scene<SceneCodeDrawing>;
  page?: number;
  /** Image `ref` to a URL the page may load. */
  images?: Record<string, string>;
  embedFonts?: boolean;
  /** Accessible name for the drawing. */
  label: string;
  /** Drawn over the page in its millimetre frame (the designer's block outlines). */
  children?: ReactNode;
}) {
  const prefix = `ps${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const p = scene.pages[page];
  if (!p) return null;
  let n = 0;
  const ctx: Ctx = { images, next: () => `${prefix}-${n++}` };
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${p.wMm} ${p.hMm}`}
      width={`${p.wMm}mm`}
      height={`${p.hMm}mm`}
      role="img"
      aria-label={label}
      data-face={p.face}
    >
      {embedFonts && <style>{PRINT_FONT_CSS}</style>}
      <Items items={p.items} ctx={ctx} />
      {children}
    </svg>
  );
}
