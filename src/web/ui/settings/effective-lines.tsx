import { SETTINGS_COPY } from './copy.ts';
import { type EffectiveLine, SOURCE_LABEL } from './types.ts';

/**
 * The server's merged result under a field. Read-only text: the kit never computes a value. A deny
 * line reads "none" even when the server sends an empty value (an empty network intersection
 * admits nothing), in the danger tone so a refusal is not mistaken for an unset field.
 */
export function EffectiveLines({ lines }: { lines: readonly EffectiveLine[] | undefined }) {
  if (!lines || lines.length === 0) return null;
  return (
    <ul className="m-0 flex list-none flex-col gap-1 p-0 text-xs text-fg-muted">
      {lines.map((line, index) => {
        const deny = line.rule === 'deny';
        const value = line.value.trim() === '' && deny ? SETTINGS_COPY.none : line.value;
        return (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: two lines may share label and value; the server's order is stable
            key={`${index}:${line.label}:${line.value}`}
            data-effective
            data-rule={line.rule}
          >
            <span>{`${line.label || SETTINGS_COPY.effective}: `}</span>
            <span className={deny ? 'font-medium text-danger' : 'text-fg'}>{value}</span>
            <span>
              {' '}
              ·{' '}
              {line.sources
                .map((s) => SOURCE_LABEL[s])
                .join(line.rule === 'intersect' || deny ? ' ∩ ' : ', ')}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
