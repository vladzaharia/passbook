import { FormField, Input, Label, SegmentedControl, Textarea } from '../../../ui/index.ts';
import { useCommit } from './print-commit.ts';

/** A text field that commits on blur or Enter (Shift+Enter breaks a line in a multiline one). */
export function Committed({
  label,
  value,
  commit,
  multiline,
  maxLength = 40,
}: {
  label: string;
  value: string;
  commit: (v: string) => boolean;
  multiline?: boolean;
  maxLength?: number;
}) {
  const { props, nonce } = useCommit((v) => (v === value ? undefined : commit(v)));
  return (
    <FormField label={label}>
      {(c) =>
        multiline ? (
          <Textarea
            {...c}
            onChange={props.onChange}
            onBlur={props.onBlur}
            key={`${value}:${nonce}`}
            defaultValue={value}
            rows={3}
            maxLength={maxLength}
          />
        ) : (
          <Input
            {...c}
            {...props}
            key={`${value}:${nonce}`}
            defaultValue={value}
            maxLength={maxLength}
          />
        )
      }
    </FormField>
  );
}

/** A short fixed choice; picking the set value again clears it when `clear` is given. */
export function Choice<V extends string>({
  label,
  value,
  options,
  onPick,
}: {
  label: string;
  value: V;
  options: readonly { value: V; label: string }[];
  onPick: (value: V) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col">
      <Label className="mb-2">{label}</Label>
      <SegmentedControl
        label={label}
        block
        options={options}
        value={value}
        onValueChange={onPick}
      />
    </div>
  );
}

export const lines = (v: string) =>
  v
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

/** Two short controls on one row where the editor is wide enough, stacked where it is not. */
export function Pair({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3 @sm:grid-cols-2">{children}</div>;
}
