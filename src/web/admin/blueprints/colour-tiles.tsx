import { type KeyboardEvent, useId, useRef } from 'react';
import { cn } from '../../lib/cn.ts';
import { TileFace } from '../../ui/tile-face.tsx';
import { parseColor, type Rgb, toHex } from '../templates/designer/contrast.ts';
import './blueprints.css';

export interface Colour {
  name: string;
  rgb: Rgb;
}

const same = (a: Rgb | undefined, b: Rgb) => a?.r === b.r && a.g === b.g && a.b === b.b;
const ARROWS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

const Dot = ({ fill }: { fill: string | undefined }) => (
  <span
    aria-hidden
    className="size-9 shrink-0 rounded-full border border-border-strong"
    style={fill ? { background: fill } : undefined}
  />
);

/**
 * The card colour as tiles: the blueprint's own, each offered colour, then a custom one. A radio
 * group (arrows move and pick, one tab stop).
 */
export function ColourTiles({
  colours,
  value,
  onPick,
}: {
  colours: readonly Colour[];
  value: Rgb | undefined;
  onPick: (colour: Rgb | undefined) => void;
}) {
  const root = useRef<HTMLFieldSetElement>(null);
  const customId = useId();
  const listed = value ? colours.some((c) => same(value, c.rgb)) : true;
  const custom = value !== undefined && !listed;
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const step = ARROWS[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [...(root.current?.querySelectorAll<HTMLButtonElement>('[data-colour]') ?? [])];
    const next = items[(items.indexOf(e.currentTarget) + step + items.length) % items.length];
    next?.focus();
    next?.click();
  };
  const tabStop = custom ? undefined : value ? toHex(value) : '';
  const tile = (key: string, label: string, fill: string | undefined, rgb: Rgb | undefined) => {
    const on = rgb === undefined ? value === undefined : same(value, rgb);
    return (
      <button
        key={key}
        type="button"
        data-colour=""
        {...{ role: 'radio', 'aria-checked': on }}
        tabIndex={tabStop === key ? 0 : -1}
        onClick={() => onPick(rgb)}
        onKeyDown={onKeyDown}
        className="group w-full min-w-0 cursor-pointer rounded-lg text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <TileFace label={label} media={<Dot fill={fill} />} checked={on} />
      </button>
    );
  };
  return (
    <fieldset
      ref={root}
      role="radiogroup"
      aria-label="Card colour"
      className="@container m-0 min-w-0 border-0 p-0"
    >
      <div className="grid grid-cols-3 gap-2 @max-[34rem]:grid-cols-2 @max-[26rem]:grid-cols-1">
        {tile('', 'Blueprint', undefined, undefined)}
        {colours.map((c) => tile(toHex(c.rgb), c.name, toHex(c.rgb), c.rgb))}
        <label
          htmlFor={customId}
          className="group min-w-0 cursor-pointer rounded-lg has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus"
        >
          <TileFace
            label="Custom"
            checked={custom}
            media={
              <input
                id={customId}
                type="color"
                aria-label="Custom colour"
                className={cn('bp-swatch size-9 pointer-coarse:size-9')}
                value={value ? toHex(value) : '#1d3aba'}
                onChange={(e) => onPick(parseColor(e.target.value) ?? undefined)}
              />
            }
          />
        </label>
      </div>
    </fieldset>
  );
}
