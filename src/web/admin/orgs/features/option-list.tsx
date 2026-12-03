import { useRef, useState } from 'react';
import type { EntitlementKey, EntitlementValue } from '@/shared/contracts/entitlements.ts';
import {
  canLimit,
  lockText,
  type OptionLine,
  optionLines,
  parseRecipes,
  readOption,
  writeOption,
} from '@/shared/entitlement-options.ts';
import { cn } from '@/web/lib/cn.ts';
import { CheckboxField, FormField, Input } from '@/web/ui/index.ts';

/** One option: a checkbox, and for a connector type a Limited box with its recipes. */
function OptionRow({
  line,
  value,
  onChange,
}: {
  line: OptionLine;
  value: EntitlementValue | undefined;
  onChange: (next: EntitlementValue, blank: boolean) => void;
}) {
  const read = readOption(line, value);
  const [limited, setLimited] = useState(read.state === 'limited');
  const [recipes, setRecipes] = useState(read.recipes.join(', '));
  const locked = read.locked !== undefined;
  const showLimited = limited && !locked;
  const write = (state: 'on' | 'off' | 'limited', names = parseRecipes(recipes)) =>
    onChange(
      writeOption(line, value, { state, recipes: names }),
      state === 'limited' && names.length === 0,
    );
  return (
    <div className="flex flex-col gap-1">
      <CheckboxField
        label={line.label}
        checked={read.state !== 'off' || showLimited}
        disabled={locked}
        title={read.locked ? lockText(read.locked) : undefined}
        onCheckedChange={(on) => {
          setLimited(false);
          write(on === true ? 'on' : 'off');
        }}
      />
      {canLimit(line) && !locked && (read.state !== 'off' || showLimited) ? (
        <div className="flex flex-col gap-2 pl-7">
          <CheckboxField
            label="Limited"
            checked={showLimited}
            onCheckedChange={(on) => {
              setLimited(on === true);
              write(on === true ? 'limited' : 'on');
            }}
          />
          {showLimited ? (
            <FormField
              label={`${line.label} recipes`}
              error={parseRecipes(recipes).length === 0 ? 'Name at least one recipe.' : undefined}
            >
              {(p) => (
                <Input
                  {...p}
                  autoCapitalize="off"
                  spellCheck={false}
                  value={recipes}
                  onChange={(e) => {
                    setRecipes(e.target.value);
                    write('limited', parseRecipes(e.target.value));
                  }}
                />
              )}
            </FormField>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The editor of a bundled feature: one line per option; every change goes through writeOption. */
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
  const blanks = useRef(new Set<string>());
  const lines = optionLines(featureKey) ?? [];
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
          onChange={(next, blank) => {
            if (line.connector === '*') blanks.current.clear();
            else if (blank) blanks.current.add(line.id);
            else blanks.current.delete(line.id);
            onChange(next, blanks.current.size > 0);
          }}
        />
      ))}
    </div>
  );
}
