import { PLAN_ICONS } from '@/generated/plan-icons.ts';
import { cn } from '@/web/lib/cn.ts';
import { useSvg } from './svg-markup.tsx';

export interface PlanIconProps {
  /** Preset id: trial, starter, standard, business, premium, enterprise, legacy. */
  id: string;
  /** Decorative unless labelled. */
  label?: string;
  /** One colour (currentColor) instead of the ticket's own. */
  mono?: boolean;
  className?: string;
}

/** A plan's ticket icon. */
export function PlanIcon({ id, label, mono, className }: PlanIconProps) {
  const icon = PLAN_ICONS[id];
  const svg = useSvg(mono ? icon?.mono : icon?.svg);
  if (!icon) return null;
  return (
    <span
      data-plan-icon={id}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className={cn('inline-flex size-5 shrink-0 [&>svg]:size-full', className)}
    >
      {svg}
    </span>
  );
}
