import { FlaskConical } from 'lucide-react';
import { Badge } from './badge.tsx';

/** Marks sandbox data and screens. Kept free of copy and plan icons: the scan bundle imports it. */
export function TestBadge({ className }: { className?: string | undefined }) {
  return (
    <Badge tone="warning" data-badge="test" className={className}>
      <FlaskConical aria-hidden />
      Test
    </Badge>
  );
}
