import type { Mode } from '@/shared/contracts/common.ts';
import { TestBadge } from '../test-badge.tsx';

/** The full Test marker, also used by documents that do not load compact status tooltips. */
export function ModeLabel({ mode, className }: { mode: Mode | undefined; className?: string }) {
  return mode === 'test' ? <TestBadge className={className} /> : null;
}
