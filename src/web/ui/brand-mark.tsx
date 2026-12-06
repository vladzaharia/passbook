import type { CSSProperties } from 'react';
import { BRAND_MARKS, type BrandId } from '@/generated/brand-marks.ts';
import { cn } from '@/web/lib/cn.ts';
import { BuddyFace } from './art/face.tsx';
import { useSvg } from './plan-icon.tsx';
import '@/generated/brand-marks.css';
import './brand-mark.css';

export interface BrandProps {
  id: BrandId;
  /** Height in px: 24 for mark, lockup and pill; 32 for the ticket. */
  size?: number;
  /** One colour (currentColor) instead of the foil. */
  mono?: boolean;
  /** Decorative unless labelled. */
  label?: string;
  /** Reserved for the motion chunk: marks the host so it can play a signature. Does nothing yet. */
  motion?: boolean;
  className?: string;
}

type Shape = 'mark' | 'lockup' | 'pill' | 'ticket';

const hostProps = (
  { id, size, label, motion, className }: BrandProps,
  shape: Shape,
  fallback: number,
) => ({
  'data-brand': id,
  'data-brand-shape': shape,
  ...(motion ? { 'data-brand-motion': '' } : {}),
  ...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true }),
  className: cn('pb-brand', `pb-brand-${shape}`, className),
  style: { '--pb-size': `${size ?? fallback}px` } as CSSProperties,
});

/** The glyph: Ask Buddy has no drawn mark and shows the Buddy face. */
function Glyph({ id, mono, small }: { id: BrandId; mono?: boolean; small?: boolean }) {
  const data = BRAND_MARKS[id];
  const svg = useSvg((mono ? data.mono : small ? data.small : data.mark) ?? undefined);
  if (data.kind === 'buddy') return <BuddyFace size="sm" mood="happy" className="size-full" />;
  return svg;
}

/** The 24 unit mark in the brand's foil. Below 16 px it switches to the small form. */
export function BrandMark(props: BrandProps) {
  return (
    <span {...hostProps(props, 'mark', 24)}>
      <Glyph id={props.id} mono={props.mono} small={(props.size ?? 24) < 16} />
    </span>
  );
}

/** Mark and name in Rubik 600. */
export function BrandLockup(props: BrandProps) {
  return (
    <span {...hostProps(props, 'lockup', 24)}>
      <span className="pb-brand-mark">
        <Glyph id={props.id} mono={props.mono} />
      </span>
      <span className="pb-brand-name">{BRAND_MARKS[props.id].name}</span>
    </span>
  );
}

/** Small mark and name on the brand's tint. */
export function BrandPill(props: BrandProps) {
  return (
    <span {...hostProps(props, 'pill', 24)}>
      <span className="pb-brand-mark">
        <Glyph id={props.id} mono={props.mono} small />
      </span>
      <span className="pb-brand-name">{BRAND_MARKS[props.id].name}</span>
    </span>
  );
}

/** The 48 unit ticket icon, for places that name a feature in a list or sleeve. */
export function BrandTicket(props: BrandProps) {
  const data = BRAND_MARKS[props.id];
  const svg = useSvg((props.mono ? data.ticketMono : data.ticket) ?? undefined);
  if (!svg) return null;
  return <span {...hostProps(props, 'ticket', 32)}>{svg}</span>;
}
