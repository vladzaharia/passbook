import type { LucideIcon } from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useId, useRef } from 'react';
import { cn } from '../lib/cn.ts';
import { ErrorLine } from './error-line.tsx';
import { PillFace, pillClass, pillGrid } from './pill-face.tsx';
import { PlanIcon } from './plan-icon.tsx';
import { ChoiceMark, TileFace } from './tile-face.tsx';

export interface ChoiceOption<V extends string> {
  value: V;
  label: string;
  /** One-line meaning. */
  line?: string;
  /** Tiles: under the text, outside the clamp (chips). */
  extra?: ReactNode;
  icon?: LucideIcon;
  tag?: { icon?: LucideIcon; text: string; tone?: 'muted' | 'warn' };
  /** The option is in the plan above the viewer's: shown, disabled, with the reason. */
  gate?: { plan: { id: string; name: string }; href: string; canManage: boolean };
  /** Shown but not choosable; a string is the reason ("Checking the file"), shown in place of the tag. */
  disabled?: boolean | string;
}

export interface ChoiceSection<V extends string> {
  label?: string;
  options: readonly ChoiceOption<V>[];
}

type ChoiceBase<V extends string> = {
  /** The legend. */
  label: string;
  hideLabel?: boolean;
  sections: readonly ChoiceSection<V>[];
  /** Pills: one line each, icon and word, a check when chosen; two to a row on a phone. */
  layout?: 'rows' | 'tiles' | 'pills';
  /** Tiles and pills; narrow containers use fewer. */
  columns?: 2 | 3 | 4;
  error?: string | undefined;
  /** Enter or double-click on a single choice: pick and move on. */
  onCommit?: () => void;
  idPrefix: string;
  /** The lesson target id (`data-tour`). */
  'data-tour'?: string;
};

export type ChoiceGroupProps<V extends string> = ChoiceBase<V> &
  (
    | {
        multiple: true;
        value: readonly V[];
        onChange: (next: V[]) => void;
        /** Sets of values that exclude each other: choosing one clears the rest of its set. */
        exclusive?: readonly (readonly V[])[];
      }
    | { multiple?: false; value: V | undefined; onChange: (next: V) => void }
  );

const ARROWS: Record<string, 1 | -1> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

const TAG_TONE = { muted: 'text-fg-muted', warn: 'text-warning' } as const;

/**
 * Rows or tiles for a closed set of two to about eight options. Single choice is a radio group
 * (arrows move and pick, one tab stop); multiple is a set of checkboxes. A gated or disabled option
 * stays in the list, aria-disabled, with its plan or reason in view.
 */
export function ChoiceGroup<V extends string>(props: ChoiceGroupProps<V>) {
  const {
    label,
    hideLabel,
    sections,
    layout = 'rows',
    columns = 3,
    error,
    onCommit,
    idPrefix,
  } = props;
  const root = useRef<HTMLFieldSetElement>(null);
  const uid = useId();
  const errorId = error ? `${uid}-error` : undefined;
  const tiles = layout === 'tiles';
  const pills = layout === 'pills';
  // With section labels each section is its own group; otherwise the fieldset is the group.
  const labelled = sections.some((s) => s.label);
  const groupRole = props.multiple ? 'group' : 'radiogroup';
  const kind = props.multiple ? 'check' : 'radio';
  const flat = sections.flatMap((s) => s.options);
  const isOn = (v: V) => (props.multiple ? props.value.includes(v) : props.value === v);
  const open = (o: ChoiceOption<V>) => !o.gate && !o.disabled;
  // The checked option holds the tab stop even when it is disabled; else the first open one.
  const tabStop = props.multiple
    ? undefined
    : (flat.find((o) => o.value === props.value) ?? flat.find(open) ?? flat[0])?.value;

  const pick = (o: ChoiceOption<V>) => {
    if (!open(o)) return;
    if (!props.multiple) return props.onChange(o.value);
    if (props.value.includes(o.value))
      return props.onChange(props.value.filter((v) => v !== o.value));
    const rivals = (props.exclusive ?? []).filter((set) => set.includes(o.value)).flat();
    props.onChange([...props.value.filter((v) => !rivals.includes(v)), o.value]);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, o: ChoiceOption<V>) => {
    if (props.multiple) return;
    if (e.key === 'Enter') {
      if (!open(o)) return;
      e.preventDefault();
      pick(o);
      onCommit?.();
      return;
    }
    const step = ARROWS[e.key];
    if (!step) return;
    e.preventDefault();
    const items = [
      ...(root.current?.querySelectorAll<HTMLButtonElement>('[data-choice]:not([aria-disabled])') ??
        []),
    ];
    const at = items.indexOf(e.currentTarget);
    // From a disabled checked option, the arrows land on the first or last open one.
    const next =
      at < 0
        ? items[step > 0 ? 0 : items.length - 1]
        : items[(at + step + items.length) % items.length];
    next?.focus();
    next?.click();
  };

  return (
    <fieldset
      ref={root}
      data-tour={props['data-tour']}
      role={labelled ? undefined : groupRole}
      aria-invalid={error ? true : undefined}
      aria-describedby={errorId}
      className="@container min-w-0"
    >
      <legend className={cn('mb-1.5 text-sm font-medium text-fg-strong', hideLabel && 'sr-only')}>
        {label}
      </legend>
      <div
        className={cn(
          'flex flex-col gap-3',
          error && 'rounded-lg outline-1 outline-offset-4 outline-danger',
        )}
      >
        {sections.map((s, i) => (
          <div
            key={s.label ?? i}
            {...(labelled
              ? {
                  role: groupRole,
                  'aria-labelledby': s.label ? `${uid}-s${i}` : undefined,
                  'aria-label': s.label ? undefined : label,
                  'aria-invalid': error ? true : undefined,
                }
              : {})}
            className="flex flex-col gap-2"
          >
            {s.label ? (
              <div id={`${uid}-s${i}`} className="text-xs text-fg-muted">
                {s.label}
              </div>
            ) : null}
            <div
              className={cn(
                pills
                  ? pillGrid(columns)
                  : tiles
                    ? cn(
                        'grid gap-2 @min-[26rem]:auto-rows-fr',
                        columns === 2 ? 'grid-cols-2' : 'grid-cols-3 @max-[34rem]:grid-cols-2',
                        '@max-[26rem]:grid-cols-1',
                      )
                    : 'flex flex-col gap-2',
              )}
            >
              {s.options.map((o) => {
                const on = isOn(o.value);
                const gated = !open(o);
                const id = `${idPrefix}-${o.value}`;
                const tagId = o.tag || o.gate || o.disabled ? `${id}-tag` : undefined;
                const Icon = o.icon;
                const TagIcon = o.tag?.icon;
                const tag = tagId ? (
                  <span
                    id={tagId}
                    className={cn(
                      'inline-flex items-center gap-1 text-xs',
                      !tiles && 'whitespace-nowrap',
                      o.gate || o.disabled ? 'text-fg-muted' : TAG_TONE[o.tag?.tone ?? 'muted'],
                      tiles
                        ? 'mt-1'
                        : 'order-last @max-[28rem]:basis-full @max-[28rem]:pl-12 @min-[28rem]:order-none',
                    )}
                  >
                    {o.gate ? (
                      <>
                        <PlanIcon id={o.gate.plan.id} className="size-4" />
                        Included from {o.gate.plan.name}
                      </>
                    ) : typeof o.disabled === 'string' ? (
                      o.disabled
                    ) : (
                      <>
                        {TagIcon ? <TagIcon aria-hidden className="size-3" /> : null}
                        {o.tag?.text}
                      </>
                    )}
                  </span>
                ) : null;
                return (
                  <div key={o.value} className="flex min-w-0 flex-col gap-1">
                    <button
                      type="button"
                      id={id}
                      data-choice=""
                      {...{ role: props.multiple ? 'checkbox' : 'radio', 'aria-checked': on }}
                      aria-disabled={gated || undefined}
                      aria-describedby={[tagId, errorId].filter(Boolean).join(' ') || undefined}
                      tabIndex={props.multiple || o.value === tabStop ? 0 : -1}
                      onClick={() => pick(o)}
                      onDoubleClick={() => !gated && !props.multiple && onCommit?.()}
                      onKeyDown={(e) => onKeyDown(e, o)}
                      className={cn(
                        'group w-full min-w-0 rounded-lg text-left',
                        tiles && 'flex flex-1',
                        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
                        gated ? 'cursor-not-allowed' : 'cursor-pointer',
                        pills && pillClass(on, gated),
                        !tiles &&
                          !pills &&
                          cn(
                            'relative flex min-h-15 flex-wrap items-center gap-x-3 gap-y-1 border p-3 wl-colors pointer-coarse:min-h-11',
                            on
                              ? 'border-accent bg-accent-subtle shadow-[inset_0_0_0_1px_var(--pk-accent)]'
                              : 'border-border-strong bg-surface-raised',
                            !gated && 'hover:border-fg-muted',
                          ),
                      )}
                    >
                      {tiles ? (
                        <TileFace
                          label={o.label}
                          description={o.line}
                          icon={Icon}
                          checked={on}
                          kind={kind}
                          gated={gated}
                          invalid={Boolean(error)}
                          extra={
                            tag || o.extra ? (
                              <>
                                {o.extra}
                                {tag}
                              </>
                            ) : undefined
                          }
                        />
                      ) : pills ? (
                        <PillFace label={o.label} icon={Icon} checked={on} />
                      ) : (
                        <>
                          <span
                            className={cn(
                              'flex min-w-0 flex-1 items-center gap-3',
                              gated && 'opacity-60',
                            )}
                          >
                            {Icon ? (
                              <span
                                aria-hidden
                                className={cn(
                                  'inline-flex size-9 shrink-0 items-center justify-center rounded-md border bg-surface-sunken',
                                  on
                                    ? 'border-accent/45 text-accent-fg'
                                    : 'border-border text-fg-muted',
                                )}
                              >
                                <Icon className="size-5" />
                              </span>
                            ) : null}
                            <span className="flex min-w-0 flex-col">
                              <span className="truncate text-sm font-semibold text-fg-strong">
                                {o.label}
                              </span>
                              {o.line ? (
                                <span className="text-xs text-fg-muted">{o.line}</span>
                              ) : null}
                            </span>
                          </span>
                          {tag}
                          <ChoiceMark checked={on} kind={kind} />
                        </>
                      )}
                    </button>
                    {o.gate?.canManage ? (
                      <a
                        href={o.gate.href}
                        className="w-fit pl-3 text-xs text-accent-fg underline-offset-4 hover:underline pointer-coarse:min-h-11 pointer-coarse:content-center"
                      >
                        Upgrade
                      </a>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {error ? (
        <div className="mt-2">
          <ErrorLine id={errorId}>{error}</ErrorLine>
        </div>
      ) : null}
    </fieldset>
  );
}
