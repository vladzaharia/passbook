import { ArrowLeft, Copy, MoreHorizontal, MoveRight, RotateCcw, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import type { BlockRegion } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '../../../ui/index.ts';

export interface MoveTarget {
  region: BlockRegion;
  label: string;
  /** Why it cannot take the block; absent when it can. */
  reason?: string | undefined;
}

export interface BlockMenuProps {
  name: string;
  /** Regions of the same face; empty until the design has loaded. */
  targets: readonly MoveTarget[];
  moveReason: string | undefined;
  duplicateReason: string | undefined;
  /** Absent on a block of the organisation's own; `unchanged` disables it. */
  reset?: { unchanged: boolean; run: () => void } | undefined;
  onMove: (region: BlockRegion) => void;
  onDuplicate: () => void;
  onRemove: () => void;
}

const Why = ({ children }: { children?: ReactNode }) =>
  children ? <span className="ml-auto pl-3 text-xs text-fg-muted">{children}</span> : null;

/** A block row's menu: Move to… (its targets replace the items), Duplicate, Reset, Remove. */
export function BlockMenu(p: BlockMenuProps) {
  const [view, setView] = useState<'main' | 'move'>('main');
  const moveOff = p.targets.length === 0 || !!p.moveReason;
  return (
    <DropdownMenu onOpenChange={(o) => o && setView('main')}>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={COPY.menuOf(p.name)}
          icon={<MoreHorizontal aria-hidden />}
          size="sm"
          className="cursor-pointer"
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {view === 'main' ? (
          <>
            <DropdownMenuItem
              disabled={moveOff}
              onSelect={(e) => {
                e.preventDefault();
                setView('move');
              }}
            >
              <MoveRight aria-hidden />
              {COPY.moveItem}
              <Why>{p.moveReason}</Why>
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!!p.duplicateReason} onSelect={p.onDuplicate}>
              <Copy aria-hidden />
              {COPY.duplicate}
              <Why>{p.duplicateReason}</Why>
            </DropdownMenuItem>
            {p.reset ? (
              <DropdownMenuItem disabled={p.reset.unchanged} onSelect={p.reset.run}>
                <RotateCcw aria-hidden />
                {COPY.resetBlock}
                <Why>{p.reset.unchanged ? COPY.why.unchanged : undefined}</Why>
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onSelect={p.onRemove}>
              <Trash2 aria-hidden />
              {COPY.removeBlock}
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuLabel>{COPY.moveTo}</DropdownMenuLabel>
            {p.targets.map((t) => (
              <DropdownMenuItem
                key={t.region}
                disabled={!!t.reason}
                onSelect={() => p.onMove(t.region)}
              >
                <MoveRight aria-hidden />
                {t.label}
                <Why>{t.reason}</Why>
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={(e) => {
                e.preventDefault();
                setView('main');
              }}
            >
              <ArrowLeft aria-hidden />
              {COPY.back}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
