import { ChevronRight, Pin } from 'lucide-react';
import type { Block, BlockRegion } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Badge, Callout, FormField, Select, SwitchRow } from '../../../ui/index.ts';
import { PatchEditor, type SetPatch } from './print-block-editor.tsx';
import { summaryOf } from './print-outline-model.ts';
import type { Manifest, Option } from './scan/scan-fields.tsx';
import { Keys, nudgeKey } from './shared/outline/outline-ui.tsx';

export interface MoveTarget {
  region: BlockRegion;
  label: string;
  /** Why it cannot take the block; absent when it can. */
  reason?: string | undefined;
}

export interface BlockNote {
  tone: 'warning' | 'danger';
  text: string;
  /** The chip a warning shows while its row is closed. */
  badge?: string | undefined;
}

export interface PrintBlockRowProps {
  block: Block;
  name: string;
  index: number;
  length: number;
  open: boolean;
  options: Option[];
  manifest: Manifest;
  keepFull: boolean;
  /** Regions of the same face the block can move to; empty until the design has loaded. */
  targets: readonly MoveTarget[];
  moveReason: string | undefined;
  notes: readonly BlockNote[];
  badge: string | undefined;
  duplicateReason: string | undefined;
  onToggle: () => void;
  set: SetPatch;
  onNudge: (delta: -1 | 1) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onMove: (region: BlockRegion) => void;
}

/** One block of a region: kind and summary, move and remove, and its editor when open. */
export function PrintBlockRow(p: PrintBlockRowProps) {
  const { block } = p;
  const summary = summaryOf(block);
  // A fit warning is a chip while the row is closed and a sentence once open; an error always shows.
  const shown = p.notes.filter((n) => n.tone === 'danger' || p.open || !n.badge);
  return (
    <li
      className="dz-row grid gap-2"
      data-open={p.open || undefined}
      data-testid={`block-${block.id}`}
    >
      <div className="flex items-center justify-between gap-1">
        <button
          type="button"
          className="dz-pick cursor-pointer"
          data-target={`print:${block.id}`}
          aria-expanded={p.open}
          aria-label={`${p.name}${summary ? `: ${summary}` : ''}`}
          onClick={p.onToggle}
          onKeyDown={(e) => nudgeKey(e, p.onNudge)}
        >
          <span className="flex min-w-0 items-center gap-2">
            <ChevronRight
              aria-hidden
              className={`size-4 shrink-0 transition-transform ${p.open ? 'rotate-90' : ''}`}
            />
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-fg-strong">
              {COPY.addKind[block.kind]}
              {summary ? <span className="font-normal text-fg-muted"> {summary}</span> : null}
            </span>
            {block.from ? <Badge tone="neutral">{COPY.designTag}</Badge> : null}
            {block.keep ? (
              <Pin aria-label={COPY.kept} className="size-3.5 shrink-0 text-fg-muted" />
            ) : null}
            {p.badge ? <Badge tone="warning">{p.badge}</Badge> : null}
          </span>
        </button>
        <Keys
          name={p.name}
          index={p.index}
          length={p.length}
          onMove={p.onNudge}
          onDuplicate={p.onDuplicate}
          disabledDuplicate={p.duplicateReason}
          onRemove={p.onRemove}
        />
      </div>
      {shown.map((n) => (
        <div key={n.text} role={n.tone === 'danger' ? 'alert' : undefined}>
          <Callout tone={n.tone}>{n.text}</Callout>
        </div>
      ))}
      {p.open ? (
        <div className="grid gap-3 border-t border-border pt-3">
          <div className="@container grid gap-3">
            <PatchEditor block={block} options={p.options} manifest={p.manifest} set={p.set} />
          </div>
          {p.targets.length > 0 || p.moveReason ? (
            <FormField label={COPY.moveTo}>
              {(c) => (
                <Select
                  id={c.id}
                  aria-describedby={c['aria-describedby']}
                  value=""
                  placeholder={COPY.moveHere}
                  disabled={!!p.moveReason}
                  options={p.targets.map((t) => ({
                    value: t.region,
                    label: t.label,
                    disabled: !!t.reason,
                    ...(t.reason ? { title: t.reason } : {}),
                  }))}
                  onValueChange={(r) => p.onMove(r as BlockRegion)}
                />
              )}
            </FormField>
          ) : null}
          <SwitchRow
            label={COPY.keep}
            checked={block.keep === true}
            disabled={!block.keep && p.keepFull}
            onCheckedChange={(on) => p.set({ keep: on ? true : null })}
          />
        </div>
      ) : null}
    </li>
  );
}
