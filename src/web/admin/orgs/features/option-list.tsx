import { useState } from 'react';
import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import {
  canLimit,
  lockText,
  type OptionLine,
  type OptionRead,
  optionLines,
  parseRecipes,
  readOption,
  sameRead,
  writeOption,
} from '@/shared/entitlement-options.ts';
import { cn } from '@/web/lib/cn.ts';
import { CheckboxField, FormField, Input } from '@/web/ui/index.ts';

/** The recipes field text being typed, by line id. Everything else is read from the value. */
type Typed = Readonly<Record<string, string>>;

/** A typed text still belongs to its line while the value reads Limited to those recipes, or Off for a blank one. */
const stillTyped = (read: OptionRead, text: string): boolean => {
  if (read.locked !== undefined) return false;
  const recipes = parseRecipes(text);
  return recipes.length === 0
    ? read.state === 'off'
    : sameRead(read, { state: 'limited', recipes });
};

const isBlank = (typed: Typed): boolean =>
  Object.values(typed).some((t) => !parseRecipes(t).length);

/** One option: a checkbox, and for a connector type a Limited box with its recipes. */
function OptionRow({
  line,
  value,
  text,
  onWrite,
}: {
  line: OptionLine;
  value: EntitlementValue | undefined;
  /** The recipes text while this line is Limited and being edited; undefined when the value alone says it. */
  text: string | undefined;
  onWrite: (next: EntitlementValue, text: string | undefined) => void;
}) {
  const read = readOption(line, value);
  const locked = read.locked !== undefined;
  const limited = !locked && (read.state === 'limited' || text !== undefined);
  const shown = text ?? read.recipes.join(', ');
  const write = (state: 'on' | 'off' | 'limited', names: string[], typed: string | undefined) =>
    onWrite(writeOption(line, value, { state, recipes: names }), typed);
  return (
    <div className="flex flex-col gap-1">
      <CheckboxField
        label={line.label}
        checked={read.state !== 'off' || limited}
        disabled={locked}
        title={read.locked ? lockText(read.locked) : undefined}
        onCheckedChange={(on) => write(on === true ? 'on' : 'off', [], undefined)}
      />
      {canLimit(line) && !locked && (read.state !== 'off' || limited) ? (
        <div className="flex flex-col gap-2 pl-7">
          <CheckboxField
            label="Limited"
            checked={limited}
            onCheckedChange={(on) =>
              on === true
                ? write('limited', parseRecipes(shown), shown)
                : write('on', [], undefined)
            }
          />
          {limited ? (
            <FormField
              label={`${line.label} recipes`}
              error={parseRecipes(shown).length === 0 ? 'Name at least one recipe.' : undefined}
            >
              {(p) => (
                <Input
                  {...p}
                  autoCapitalize="off"
                  spellCheck={false}
                  value={shown}
                  onChange={(e) => write('limited', parseRecipes(e.target.value), e.target.value)}
                />
              )}
            </FormField>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * The editor of a bundled feature: one line per option, every line read from the value on each render, every
 * change going through writeOption. What shows is what the value holds.
 */
export function OptionList({
  featureKey,
  value,
  onChange,
}: {
  featureKey: EntitlementKey;
  value: EntitlementValue | undefined;
  /** `blank` is true while a Limited line has no recipe: the value then reads as Off and must not be saved. */
  onChange: (next: EntitlementValue, blank: boolean) => void;
}) {
  const [typed, setTyped] = useState<Typed>({});
  const lines = optionLines(featureKey) ?? [];
  // Text whose line no longer reads as it was typed (the value changed by another control) is dropped.
  const live = Object.fromEntries(
    lines.flatMap((l) => {
      const t = typed[l.id];
      return t !== undefined && stillTyped(readOption(l, value), t) ? [[l.id, t]] : [];
    }),
  );
  if (Object.keys(live).length !== Object.keys(typed).length) setTyped(live);
  return (
    <div
      className={cn(
        'flex max-h-[50vh] flex-col gap-2 overflow-y-auto',
        lines.length > 6 && 'rounded-md border border-border p-3',
      )}
    >
      {lines.map((line) => (
        <OptionRow
          key={line.id}
          line={line}
          value={value}
          text={live[line.id]}
          onWrite={(next, text) => {
            const rest = Object.fromEntries(Object.entries(live).filter(([id]) => id !== line.id));
            // All connectors replaces every type line, so no typed text survives it.
            const kept = line.connector === '*' ? {} : rest;
            const nextTyped = text === undefined ? kept : { ...kept, [line.id]: text };
            setTyped(nextTyped);
            onChange(next, isBlank(nextTyped));
          }}
        />
      ))}
    </div>
  );
}
