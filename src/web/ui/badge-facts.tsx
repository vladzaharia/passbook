import { CODE_COPY } from '../../shared/copy/developers-code.ts';
import { cn } from '../lib/cn.ts';
import { Badge } from './badge.tsx';
import { PlanIcon, type PlanIconProps } from './plan-icon.tsx';

/** Facts about a thing, not its state: environment, SDK, plan, Test. */

/** The environment a sample runs in, as code: `$PASSBOOK_KEY`. */
export function EnvBadge({ name, className }: { name: string; className?: string }) {
  return (
    <Badge tone="neutral" data-badge="env" className={cn('font-mono', className)}>
      {name}
    </Badge>
  );
}

/** Text, not a dot: the language's SDK is not published and the sample is plain HTTP. */
export function SdkBadge({ lang, className }: { lang?: string; className?: string }) {
  return (
    <Badge
      tone="info"
      data-badge="sdk"
      data-lang={lang}
      title={CODE_COPY.sdkTip}
      className={className}
    >
      {CODE_COPY.sdkPreview}
      <span className="sr-only">. {CODE_COPY.sdkTip}</span>
    </Badge>
  );
}

/** The plan's name with its ticket icon. */
export function PlanBadge({
  plan,
  children,
  className,
}: {
  plan: PlanIconProps['id'];
  children: string;
  className?: string;
}) {
  return (
    <Badge tone="accent" data-badge="plan" className={className}>
      <PlanIcon id={plan} className="size-3.5" />
      {children}
    </Badge>
  );
}

export { TestBadge } from './test-badge.tsx';
