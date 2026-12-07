import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { Buddy } from '../../ui/art/buddy.tsx';
import { InfoLine } from './info-line.tsx';
import type { ModuleSize } from './types.ts';

export interface HelpProps {
  /** Buddy points to the desk only when no other Buddy is on the view. */
  buddy?: boolean;
  /** False hides the module (no desk to ask at). */
  show?: boolean;
  size?: ModuleSize;
  className?: string;
}

/** M8. "Need help? Ask at the desk". */
export function Help({ buddy, show = true, size = 'M', className }: HelpProps) {
  if (!show) return null;
  return (
    <InfoLine icon="help" label={CUSTOMER_COPY.help} kind="help" size={size} className={className}>
      <b>{CUSTOMER_COPY.help}</b>
      {buddy ? (
        <span className="sm-help-buddy" aria-hidden="true">
          <Buddy scene="wave" size="xs" still />
        </span>
      ) : null}
    </InfoLine>
  );
}
