import type { AssistantRun } from '@/shared/contracts/assistant.ts';
import { AI_CHANGE } from '../../../shared/copy/assistant-ui.ts';

/** A field's value as the member would read it. */
export function showValue(v: unknown): string {
  if (v === undefined || v === null || v === '') return AI_CHANGE.pass.empty;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

const label = (field: string) =>
  field
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[._-]+/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());

/** The pass fields a change would touch, each as it is now and as it would be. */
export function PassChangeCompare({ run }: { run: AssistantRun }) {
  const rows = run.proposal?.kind === 'pass' ? run.proposal.changes : [];
  return (
    <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-0 border-collapse text-sm">
        <thead>
          <tr className="bg-surface-sunken text-left text-xs uppercase tracking-wide text-fg-muted">
            <th scope="col" className="px-3 py-2 font-medium">
              {AI_CHANGE.pass.field}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {AI_CHANGE.before}
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              {AI_CHANGE.after}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.field}>
              <th
                scope="row"
                className="px-3 py-2.5 text-left align-top font-medium text-fg-strong"
              >
                {label(r.field)}
              </th>
              <td className="break-words px-3 py-2.5 align-top text-fg-muted">
                {showValue(r.before)}
              </td>
              <td className="break-words px-3 py-2.5 align-top font-medium text-fg-strong">
                {showValue(r.after)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
