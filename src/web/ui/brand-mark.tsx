import type { CSSProperties } from 'react';
import type { BrandMarkData } from '@/generated/brand-marks/types.ts';
import { cn } from '@/web/lib/cn.ts';
import { type BrandMotionProps, useBrandMotion } from './brand-mark-motion.ts';
import { useSvg } from './plan-icon.tsx';
import '@/generated/brand-marks.css';
import './brand-mark.css';

export type { BrandMotion, BrandMotionTrigger } from './brand-mark-motion.ts';

export interface BrandProps {
  /** One brand's data: `import { BRAND } from '@/generated/brand-marks/<id>.ts'`, or lazily. Never the all-brands index. */
  brand: BrandMarkData;
  /** Height in px: 24 for mark, lockup and pill; 32 for the ticket. */
  size?: number;
  /** One colour (currentColor) instead of the foil. */
  mono?: boolean;
  /** Decorative unless labelled. */
  label?: string;
  className?: string;
}

/** Mark, lockup and pill can move: `motion` with a `trigger`. The ticket stays still. */
export type MovingBrandProps = BrandProps & BrandMotionProps;

type Shape = 'mark' | 'lockup' | 'pill' | 'ticket';

const hostProps = (
  { brand, size, label, className }: BrandProps,
  shape: Shape,
  fallback: number,
) => ({
  'data-brand': brand.id,
  'data-brand-shape': shape,
  // A lockup or pill shows its name, so unlabelled it stays readable; only the glyph is hidden.
  ...(label
    ? { role: 'img', 'aria-label': label }
    : shape === 'mark' || shape === 'ticket'
      ? { 'aria-hidden': true }
      : {}),
  className: cn('pb-brand', `pb-brand-${shape}`, className),
  style: { '--pb-size': `${size ?? fallback}px` } as CSSProperties,
});

/** The glyph, drawn from the generated data. */
function Glyph({ data, mono, small }: { data: BrandMarkData; mono?: boolean; small?: boolean }) {
  const svg = useSvg(
    (mono ? (small ? data.smallMono : data.mono) : small ? data.small : data.mark) ?? undefined,
  );
  return svg;
}

/** The 24 unit mark in the brand's foil. Below 16 px it switches to the small form. */
export function BrandMark(props: MovingBrandProps) {
  const moving = useBrandMotion(props.brand.id, props);
  return (
    <span {...hostProps(props, 'mark', 24)} {...moving}>
      <Glyph data={props.brand} mono={props.mono} small={(props.size ?? 24) < 16} />
    </span>
  );
}

/** Mark and name in Rubik 600. */
export function BrandLockup(props: MovingBrandProps) {
  const moving = useBrandMotion(props.brand.id, props);
  return (
    <span {...hostProps(props, 'lockup', 24)} {...moving}>
      <span className="pb-brand-mark" aria-hidden="true">
        <Glyph data={props.brand} mono={props.mono} />
      </span>
      <span className="pb-brand-name">{props.brand.name}</span>
    </span>
  );
}

/** Small mark and name on the brand's tint. */
export function BrandPill(props: MovingBrandProps) {
  const moving = useBrandMotion(props.brand.id, props);
  return (
    <span {...hostProps(props, 'pill', 24)} {...moving}>
      <span className="pb-brand-mark" aria-hidden="true">
        <Glyph data={props.brand} mono={props.mono} small />
      </span>
      <span className="pb-brand-name">{props.brand.name}</span>
    </span>
  );
}

/** The 48 unit ticket icon, for places that name a feature in a list or sleeve. */
export function BrandTicket(props: BrandProps) {
  const { ticket, ticketMono } = props.brand;
  const svg = useSvg((props.mono ? ticketMono : ticket) ?? undefined);
  if (!svg) return null;
  return <span {...hostProps(props, 'ticket', 32)}>{svg}</span>;
}
