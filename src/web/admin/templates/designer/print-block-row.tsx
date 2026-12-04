import { Layers, Pin } from 'lucide-react';
import type { Block } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Badge, Callout } from '../../../ui/index.ts';
import type { SetPatch } from './print-block-editor.tsx';
import { BlockInspector } from './print-block-inspector.tsx';
import { BlockMenu, type BlockMenuProps } from './print-block-menu.tsx';
import { KIND_ICON } from './print-kind-icons.ts';
import { summaryOf } from './print-outline-model.ts';
import type { Manifest, Option } from './scan/scan-fields.tsx';
import { Keys, nudgeKey } from './shared/outline/outline-ui.tsx';

export interface BlockNote {
  tone: 'warning' | 'danger';
  text: string;
  /** The chip a warning shows while its row is closed. */
  badge?: string | undefined;
}

export interface PrintBlockRowProps extends Omit<BlockMenuProps, 'onRemove'> {
  block: Block;
  index: number;
  length: number;
  open: boolean;
  options: Option[];
  manifest: Manifest;
  keepFull: boolean;
  notes: readonly BlockNote[];
  badge: string | undefined;
  onToggle: () => void;
  set: SetPatch;
  onNudge: (delta: -1 | 1) => void;
  onRemove: () => void;
}

/** One block of a region: the scan outline's row with its icon, summary, chips, keys and menu. */
export function PrintBlockRow(p: PrintBlockRowProps) {
  const { block } = p;
  const Icon = KIND_ICON[block.kind];
  const summary = summaryOf(block);
  // A fit warning is a chip while the row is closed and a sentence once open; an error always shows.
  const shown = p.notes.filter((n) => n.tone === 'danger' || p.open || !n.badge);
  const error = p.notes.some((n) => n.tone === 'danger');
  const chips = block.from || block.keep || p.badge || error;
  return (
    <li className="dz-row" data-open={p.open || undefined} data-testid={`block-${block.id}`}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          className="dz-pick cursor-pointer"
          data-target={`print:${block.id}`}
          aria-expanded={p.open}
          aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
          onClick={p.onToggle}
          onKeyDown={(e) => nudgeKey(e, p.onNudge)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <Icon aria-hidden className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                <span className="shrink-0 text-sm font-medium text-fg-strong">
                  {COPY.addKind[block.kind]}
                </span>
                {chips ? (
                  <span className="flex flex-wrap items-center gap-1">
                    {block.from ? (
                      <Badge tone="neutral" className="border-transparent bg-transparent px-1">
                        <Layers aria-hidden />
                        <span className="max-sm:sr-only">{COPY.designTag}</span>
                      </Badge>
                    ) : null}
                    {block.keep ? (
                      <Badge tone={error ? 'danger' : 'neutral'}>
                        <Pin aria-hidden className="size-3" />
                        {COPY.kept}
                      </Badge>
                    ) : null}
                    {p.badge ? <Badge tone="warning">{p.badge}</Badge> : null}
                  </span>
                ) : null}
              </span>
              {summary ? (
                <span className="block truncate text-xs text-fg-muted">{summary}</span>
              ) : null}
            </span>
          </span>
        </button>
        <div className="flex shrink-0 items-center max-sm:[&_button]:size-10">
          <Keys
            name={p.name}
            index={p.index}
            length={p.length}
            onMove={p.onNudge}
            menu={
              <BlockMenu
                name={p.name}
                targets={p.targets}
                moveReason={p.moveReason}
                duplicateReason={p.duplicateReason}
                reset={p.reset}
                onMove={p.onMove}
                onDuplicate={p.onDuplicate}
                onRemove={p.onRemove}
              />
            }
          />
        </div>
      </div>
      {shown.map((n) => (
        <div key={n.text} role={n.tone === 'danger' ? 'alert' : undefined}>
          <Callout tone={n.tone}>{n.text}</Callout>
        </div>
      ))}
      {p.open ? (
        <BlockInspector
          block={block}
          options={p.options}
          manifest={p.manifest}
          set={p.set}
          keepFull={p.keepFull}
        />
      ) : null}
    </li>
  );
}
