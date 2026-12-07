import type { ReactNode } from 'react';
import { Badge } from '../badge.tsx';
import { Button } from '../button.tsx';
import { EffectiveLines } from './effective-lines.tsx';
import { SourceChip } from './source-chip.tsx';
import { type GroupView, type Level, SOURCE_LABEL } from './types.ts';

export interface SettingsGroupProps {
  group: GroupView;
  title: string;
  /** The level this sheet edits. */
  level: Level;
  /** One line shown while the group is inherited. */
  summary: ReactNode;
  /** The fields, shown only while this level owns the group. */
  children: ReactNode;
  onOverride: (key: string) => void;
  onReset: (key: string) => void;
}

/**
 * One group: title and source chip, then either the inherited summary with Override, or the fields
 * with "Reset to <parent>". Controls that cannot apply are not drawn: no Override where the group
 * does not accept this level, no Reset where this level holds nothing, no fields on a template-owned
 * group.
 */
export function SettingsGroup({
  group,
  title,
  level,
  summary,
  children,
  onOverride,
  onReset,
}: SettingsGroupProps) {
  const owned = group.source === level;
  const accepts = group.levels.includes(level);
  const templateOwned = group.source === 'template';
  const parent = (group.parentSource ? SOURCE_LABEL[group.parentSource] : 'Default').toLowerCase();
  return (
    <section
      aria-label={title}
      data-group={group.key}
      data-owned={owned ? 'true' : 'false'}
      className="flex flex-col gap-3 py-4"
    >
      <header className="flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-fg-strong">{title}</h3>
          <SourceChip source={group.source} />
          {group.warning ? <Badge tone="warning">{group.warning}</Badge> : null}
        </div>
        {owned && accepts ? (
          <Button variant="ghost" size="sm" onClick={() => onReset(group.key)}>
            Reset to {parent}
          </Button>
        ) : null}
        {!owned && accepts && !templateOwned ? (
          <Button variant="outline" size="sm" onClick={() => onOverride(group.key)}>
            Override
          </Button>
        ) : null}
      </header>
      {templateOwned ? (
        <p className="text-sm text-fg-muted">
          Template{group.templateName ? `: ${group.templateName}` : ''}
        </p>
      ) : owned ? (
        <div className="flex flex-col gap-4">{children}</div>
      ) : (
        <div className="text-sm text-fg">{summary}</div>
      )}
      <EffectiveLines lines={group.effective} />
    </section>
  );
}
