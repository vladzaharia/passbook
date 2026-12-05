import { MINTABLE_SCOPES } from '@/shared/contracts/api-keys.ts';
import { Checkbox, Label } from '@/web/ui/index.ts';
import { useTerminals } from './terminals.ts';

export const SCOPES = MINTABLE_SCOPES;

/** The terminals a scan key may act as; fixed when the key is made. */
export function TerminalRows({
  orgId,
  value,
  onChange,
  error,
}: {
  orgId: string | null;
  value: readonly string[];
  onChange: (next: string[]) => void;
  error?: string | undefined;
}) {
  const terminals = useTerminals(orgId, true);
  return (
    <fieldset
      className="flex min-w-0 flex-col"
      aria-describedby={error ? 'terminals-error' : undefined}
    >
      <legend className="sr-only">Terminals</legend>
      {terminals.isError ? (
        <p className="text-sm text-danger">Terminals did not load.</p>
      ) : terminals.data?.length === 0 ? (
        <p className="text-sm text-fg-muted">No terminals. Add one in Scanning.</p>
      ) : (
        <ul className="divide-y divide-border rounded-md border border-border-strong">
          {(terminals.data ?? []).map((t, i) => {
            const id = `terminal-${t.id}`;
            const flagged = Boolean(error) && i === 0;
            return (
              <li key={t.id} className="flex min-h-11 items-center gap-3 px-3 py-2">
                <Checkbox
                  id={id}
                  aria-invalid={flagged || undefined}
                  aria-describedby={flagged ? 'terminals-error' : undefined}
                  checked={value.includes(t.id)}
                  onCheckedChange={(c) =>
                    onChange(c === true ? [...value, t.id] : value.filter((x) => x !== t.id))
                  }
                />
                <Label htmlFor={id} className="min-w-0 flex-1 font-normal">
                  {t.name}
                </Label>
              </li>
            );
          })}
        </ul>
      )}
      {error ? (
        <p id="terminals-error" className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}
