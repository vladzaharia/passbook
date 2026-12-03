import type { BlockBox } from '@/passkit/print/layout.ts';

export interface BoxHandlers {
  hover: string | null;
  selected: string | null;
  /** The block's name, for the box's accessible label. */
  names: ReadonlyMap<string, string>;
  onHover: (id: string | null) => void;
  onPick: (id: string) => void;
}

const INK = '#1d4ed8';

/** Each drawn block's box over the page: transparent to the eye, a target for hover and click; outlined while hovered or selected. */
export function BlockBoxes({
  boxes,
  hover,
  selected,
  names,
  onHover,
  onPick,
}: { boxes: readonly BlockBox[] } & BoxHandlers) {
  const lit = (id: string) => id === hover || id === selected;
  return (
    <g data-testid="print-boxes">
      {boxes.map((b) => (
        // biome-ignore lint/a11y/useSemanticElements: an SVG region cannot be a button element
        <g
          key={b.id}
          role="button"
          tabIndex={0}
          aria-label={names.get(b.id) ?? b.id}
          aria-pressed={b.id === selected}
          data-block={b.id}
          data-lit={lit(b.id) || undefined}
          className="cursor-pointer outline-none"
          onPointerEnter={() => onHover(b.id)}
          onPointerLeave={() => onHover(null)}
          onFocus={() => onHover(b.id)}
          onBlur={() => onHover(null)}
          onClick={() => onPick(b.id)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' && e.key !== ' ') return;
            e.preventDefault();
            onPick(b.id);
          }}
        >
          <rect
            x={b.rect.x}
            y={b.rect.y}
            width={b.rect.w}
            height={b.rect.h}
            fill="transparent"
            pointerEvents="all"
          />
        </g>
      ))}
      {/* Outlines draw above every target and take no pointer, so a neighbour's box is never under one. */}
      <g pointerEvents="none">
        {boxes
          .filter((b) => lit(b.id))
          .map((b) => (
            <g key={b.id} data-outline={b.id}>
              <rect
                x={b.rect.x}
                y={b.rect.y}
                width={b.rect.w}
                height={b.rect.h}
                fill={INK}
                fillOpacity={0.08}
              />
              <rect
                x={b.rect.x}
                y={b.rect.y}
                width={b.rect.w}
                height={b.rect.h}
                fill="none"
                stroke="#fff"
                strokeWidth={4}
                vectorEffect="non-scaling-stroke"
              />
              <rect
                x={b.rect.x}
                y={b.rect.y}
                width={b.rect.w}
                height={b.rect.h}
                fill="none"
                stroke={INK}
                strokeWidth={2}
                strokeDasharray={b.id === selected ? undefined : '6 3'}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          ))}
      </g>
    </g>
  );
}
