import { CheckboxField, FormField, Input } from '../../../../ui/index.ts';

type Bound = { enabled: boolean; seconds: string; deadline: string; original?: number };

export function exceptionBound(value?: { maxDurationSeconds: number; notAfter: number }): Bound {
  if (!value) return { enabled: false, seconds: '300', deadline: '' };
  const date = new Date(value.notAfter);
  const pad = (n: number) => String(n).padStart(2, '0');
  const deadline = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
  return {
    enabled: true,
    seconds: String(value.maxDurationSeconds),
    deadline,
    original: value.notAfter,
  };
}

export function exceptionTerms(bound: Bound) {
  const original =
    bound.original && exceptionBound({ maxDurationSeconds: 1, notAfter: bound.original });
  return {
    maxDurationSeconds: Number(bound.seconds),
    notAfter:
      original && original.deadline === bound.deadline && bound.original !== undefined
        ? bound.original
        : new Date(bound.deadline).getTime(),
  };
}

export function PolicyException({
  label,
  bound,
  change,
  disabled,
}: {
  label: 'Allow card-only check' | 'Allow desk skip';
  bound: Bound;
  change: (value: Bound) => void;
  disabled: boolean;
}) {
  const term = label === 'Allow card-only check' ? 'Card-only' : 'Skip';
  return (
    <div className="grid gap-2">
      <CheckboxField
        label={label}
        checked={bound.enabled}
        disabled={disabled && !bound.enabled}
        onCheckedChange={(value) => change({ ...bound, enabled: value === true })}
      />
      {bound.enabled ? (
        <>
          <FormField label={`${term} limit (seconds)`}>
            {(props) => (
              <Input
                {...props}
                type="number"
                required
                min={1}
                max={86400}
                value={bound.seconds}
                onChange={(event) => change({ ...bound, seconds: event.target.value })}
              />
            )}
          </FormField>
          <FormField label={`${term} deadline`}>
            {(props) => (
              <Input
                {...props}
                type="datetime-local"
                step={1}
                required
                value={bound.deadline}
                onChange={(event) => change({ ...bound, deadline: event.target.value })}
              />
            )}
          </FormField>
        </>
      ) : null}
    </div>
  );
}
