import type { EffectiveLine } from './types.ts';

/** The server's merged result under a field. Read-only text: the kit never computes a value. */
export function EffectiveLines({ lines }: { lines: readonly EffectiveLine[] | undefined }) {
  if (!lines || lines.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs text-fg-muted">
      {lines.map((line) => (
        <li key={`${line.label ?? ''}:${line.value}`} data-effective>
          <span>{line.label ? `${line.label}: ` : 'Effective: '}</span>
          <span className="text-fg">{line.value}</span>
          {line.via ? <span> · {line.via}</span> : null}
        </li>
      ))}
    </ul>
  );
}
