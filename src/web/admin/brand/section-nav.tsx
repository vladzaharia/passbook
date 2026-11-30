import { PASS_SETUP_COPY } from '@/shared/copy/pass-setup.ts';
import { cn } from '@/web/lib/cn.ts';
import { Badge } from '@/web/ui/index.ts';

const COPY = PASS_SETUP_COPY;
const AREAS = ['brand', 'support', 'channels'] as const;

/** Brand, Support and email, Channels: anchors to the cards, each with its open to-dos. */
export function SectionNav({ counts }: { counts: Record<(typeof AREAS)[number], number> }) {
  return (
    <nav aria-label="Sections" className="flex gap-1 overflow-x-auto border-b border-border">
      {AREAS.map((a) => (
        <a
          key={a}
          href={`#${a}`}
          className={cn(
            'inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 border-transparent px-3 text-sm font-medium text-fg-muted',
            'hover:text-fg-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          )}
        >
          {COPY.areas[a]}
          {counts[a] > 0 ? <Badge tone="warning">{counts[a]}</Badge> : null}
        </a>
      ))}
    </nav>
  );
}
