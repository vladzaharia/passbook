import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { cn } from '../../lib/cn.ts';
import { formatCount } from '../../lib/format.ts';
import { BELOW_LG, useMediaQuery } from '../../lib/media.ts';
import { Banner } from '../banner.tsx';
import { Button } from '../button.tsx';
import { SaveBar, UnsavedChangesDialog, useUnsavedChangesGuard } from '../save-bar.tsx';
import { Sheet, SheetContent } from '../sheet.tsx';
import { SETTINGS_COPY } from './copy.ts';
import { GroupGate, type GroupGateProps } from './group-gate.tsx';
import { SettingsGroup } from './settings-group.tsx';
import type { GroupView, SettingsView } from './types.ts';

export interface SettingsSheetProps {
  /** The server's view. The kit shows it and never merges, fetches or computes a value. */
  view: SettingsView;
  /** Scope chip, name, "Change type": built by the adapter. */
  header: ReactNode;
  /** Group titles from copy, by key. */
  titles: Readonly<Record<string, string>>;
  /** The fields of a group, drawn only while this level owns it. */
  renderGroup: (key: string) => ReactNode;
  /** One line shown while the group is inherited. */
  summary: (key: string) => ReactNode;
  /** The gate row for a plan-gated group the plan does not include. */
  gate: (group: GroupView) => Omit<GroupGateProps, 'title'>;
  /** The Look group: a PresetGallery. Drawn first, outside the override model. */
  look?: ReactNode;
  /** Groups drawn together under one Rehearsal anchor, e.g. the Screen section. */
  band?: { keys: readonly string[]; tour: string };
  /** The preview pane (a PreviewFrame). */
  preview?: ReactNode;
  /** Names the compact preview card below 1024 px. */
  previewTitle?: string;
  /** A SecurityCard. Never part of a group. */
  security?: ReactNode;
  /** Row names from copy, by field key, for a group's per-row source chips. */
  fieldTitles?: Readonly<Record<string, string>>;
  /** "Not on this device:" */
  notOnDeviceLabel?: string;
  onOverride: (key: string) => void;
  onReset: (key: string) => void;
  onResetAll?: () => void;
  dirty: boolean;
  /** Number of changed groups, for the bar's status line. */
  changes?: number;
  saving?: boolean;
  /** A field holds a value that cannot be saved: Save stays off until it is fixed. */
  saveDisabled?: boolean;
  onSave: () => void;
  onDiscard: () => void;
  /** A 409: "Changed elsewhere · Reload". */
  conflict?: { onReload: () => void };
  /** Drawn inside a Sheet: one column with the preview on top, and the save bar sticks to the sheet. */
  contained?: boolean;
}

/**
 * One sheet for Scanner, Operator, Customer and Kiosk. It edits exactly one level, in the order
 * the view lists the groups. Platform-off groups are absent, capability-hidden ones are named in a
 * footer line, and a gated group shows its "Included from" row. Nothing is ever drawn disabled.
 */
export function SettingsSheet({
  view,
  header,
  titles,
  renderGroup,
  summary,
  band,
  gate,
  look,
  preview,
  previewTitle = SETTINGS_COPY.preview,
  security,
  fieldTitles,
  notOnDeviceLabel = SETTINGS_COPY.notOnDevice,
  onOverride,
  onReset,
  onResetAll,
  dirty,
  changes,
  saving,
  onSave,
  saveDisabled,
  onDiscard,
  conflict,
  contained,
}: SettingsSheetProps) {
  const below = useMediaQuery(BELOW_LG);
  const compact = below && !contained;
  const [open, setOpen] = useState(false);
  const guard = useUnsavedChangesGuard(dirty);
  // A security group is the SecurityCard's: it is never overridden, reset or counted here.
  const shown = view.groups.filter((g) => !g.hidden && !g.security);
  const capabilityHidden = view.groups.filter((g) => g.hidden === 'capability' && !g.security);
  const anyOwned = shown.some((g) => g.source === view.level);
  const drawGroup = (group: GroupView) => {
    const title = titles[group.key] ?? group.key;
    if (group.gate && !group.gate.included) {
      return <GroupGate key={group.key} title={title} {...gate(group)} />;
    }
    return (
      <SettingsGroup
        key={group.key}
        group={group}
        title={title}
        level={view.level}
        summary={summary(group.key)}
        onOverride={onOverride}
        onReset={onReset}
        fieldTitles={fieldTitles}
      >
        {renderGroup(group.key)}
      </SettingsGroup>
    );
  };
  return (
    // The bottom padding is the SaveBar's height, always reserved, so the bar never covers a row.
    <div
      className={cn('flex min-w-0 flex-col gap-4', !contained && 'pb-24')}
      data-settings-sheet={view.kind}
    >
      <UnsavedChangesDialog blocker={guard} />
      {conflict ? (
        <Banner
          tone="reconnect"
          action={
            <Button variant="outline" size="sm" onClick={conflict.onReload}>
              {SETTINGS_COPY.reload}
            </Button>
          }
        >
          {SETTINGS_COPY.changedElsewhere}
        </Banner>
      ) : null}
      {header}
      {compact && preview ? (
        <>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-border bg-surface-raised px-4 text-left text-sm font-medium text-fg-strong"
          >
            {previewTitle}
            <ChevronRight aria-hidden className="size-4 text-fg-muted" />
          </button>
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetContent title={previewTitle} side="bottom" size="lg">
              {preview}
            </SheetContent>
          </Sheet>
        </>
      ) : null}
      {contained && preview ? <div className="min-w-0">{preview}</div> : null}
      <div className={cn('grid min-w-0 gap-6', !contained && 'lg:grid-cols-[minmax(0,1fr)_24rem]')}>
        <div className="flex min-w-0 flex-col divide-y divide-border">
          {look ? <div className="py-4">{look}</div> : null}
          {shown.filter((g) => !band?.keys.includes(g.key)).map(drawGroup)}
          {band && shown.some((g) => band.keys.includes(g.key)) ? (
            <div data-tour={band.tour} className="flex min-w-0 flex-col divide-y divide-border">
              {shown.filter((g) => band.keys.includes(g.key)).map(drawGroup)}
            </div>
          ) : null}
          {capabilityHidden.length > 0 ? (
            <p className="py-3 text-sm text-fg-muted" data-hidden-groups>
              {notOnDeviceLabel} {capabilityHidden.map((g) => titles[g.key] ?? g.key).join(', ')}
            </p>
          ) : null}
          {onResetAll && anyOwned ? (
            <div className="flex justify-end py-3">
              <Button variant="ghost" size="sm" onClick={onResetAll}>
                {SETTINGS_COPY.resetAll}
              </Button>
            </div>
          ) : null}
          {security ? <div className="py-4">{security}</div> : null}
        </div>
        {!compact && !contained && preview ? (
          <aside className="hidden min-w-0 lg:block">
            <div className="sticky top-20">{preview}</div>
          </aside>
        ) : null}
      </div>
      <SaveBar
        contained={contained}
        dirty={dirty}
        saving={saving}
        saveDisabled={saveDisabled}
        onSave={onSave}
        onDiscard={onDiscard}
        label={
          changes
            ? `${formatCount(changes)} ${changes === 1 ? SETTINGS_COPY.change : SETTINGS_COPY.changes}`
            : undefined
        }
      />
    </div>
  );
}
