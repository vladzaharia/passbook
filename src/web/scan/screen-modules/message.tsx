import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { InfoLine } from './info-line.tsx';
import type { ModuleSize } from './types.ts';

export const MESSAGE_MAX = 80;

export interface MessageProps {
  /** One plain line from the org. Cut at 80 characters. */
  text: string;
  size?: ModuleSize;
  className?: string;
}

/** M6. A plain org line, no ticker. Blank text renders nothing. */
export function Message({ text, size = 'M', className }: MessageProps) {
  const line = text.trim().slice(0, MESSAGE_MAX);
  if (!line) return null;
  return (
    <InfoLine
      icon="msg"
      label={CUSTOMER_COPY.message}
      kind="message"
      size={size}
      className={className}
    >
      <b>{line}</b>
    </InfoLine>
  );
}
