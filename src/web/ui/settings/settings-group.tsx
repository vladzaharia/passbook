import type { ReactNode } from 'react';
import { Badge } from '../badge.tsx';
import { Button } from '../button.tsx';
import { SETTINGS_COPY } from './copy.ts';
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
  /** The fallback badge text, from copy. */
  warningLabel?: string;
  /** Row names from copy, by field key. */
  fieldTitles?: Readonly<Record<string, string>>;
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
  warningLabel = SETTINGS_COPY.fallbackInUse,
  fieldTitles,
}: SettingsGroupProps) {
  const owned = group.source === level;
  const accepts = group.levels.includes(level);
  const templateOwned = group.source === 'template';
  // 'unknown' is a parent this build cannot name: "Reset" says no more than it knows.
  const resetLabel =
    group.parentSource === 'unknown'
      ? SETTINGS_COPY.reset
      : `${SETTINGS_COPY.resetTo} ${SOURCE_LABEL[group.parentSource].toLowerCase()}`;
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
          {group.warning ? (
            <Badge tone="warning">
              {group.warning.from === 'unknown'
                ? warningLabel
                : `${warningLabel}: ${SOURCE_LABEL[group.warning.from].toLowerCase()}`}
            </Badge>
          ) : null}
        </div>
        {owned && accepts ? (
          <Button variant="ghost" size="sm" onClick={() => onReset(group.key)}>
            {resetLabel}
          </Button>
        ) : null}
        {!owned && accepts && !templateOwned ? (
          <Button variant="outline" size="sm" onClick={() => onOverride(group.key)}>
            {SETTINGS_COPY.override}
          </Button>
        ) : null}
      </header>
      {templateOwned ? (
        <p className="text-sm text-fg-muted">
          {SETTINGS_COPY.template}
          {group.templateName ? `: ${group.templateName}` : ''}
        </p>
      ) : owned ? (
        <div className="flex flex-col gap-4">{children}</div>
      ) : (
        <div className="text-sm text-fg">{summary}</div>
      )}
      {group.fields && group.fields.length > 0 ? (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0" data-field-sources>
          {group.fields.map((field) => (
            <li key={field.key} className="flex items-center gap-1 text-xs text-fg-muted">
              <span>{fieldTitles?.[field.key] ?? field.key}</span>
              <SourceChip
                source={field.source}
                label={
                  field.template ? `${SOURCE_LABEL.template}: ${field.template.name}` : undefined
                }
              />
            </li>
          ))}
        </ul>
      ) : null}
      <EffectiveLines lines={group.effective} />
    </section>
  );
}
