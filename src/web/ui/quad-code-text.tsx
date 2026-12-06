import { groupQuadCode } from '../../shared/quad-code.ts';
import './quad-code-text.css';

export type QuadCodeTextProps = {
  code: string;
  /** `auto` stacks when the container is under 7em, about the code in one row. */
  layout?: 'row' | 'stack' | 'auto';
  tone?: 'plain' | 'two-tone';
  className?: string;
};

const cells = (group: string, prefix: string) =>
  [...group].map((ch, i) => ({ id: `${prefix}${i}`, ch, digit: /\d/.test(ch) }));

/** A QuadCode as two groups of four. Never one run of eight. */
export function QuadCodeText({
  code,
  layout = 'auto',
  tone = 'plain',
  className,
}: QuadCodeTextProps) {
  const { groups } = groupQuadCode(code);
  const parts = [
    { id: 'a', cells: cells(groups[0], 'a') },
    { id: 'b', cells: cells(groups[1], 'b') },
  ];
  return (
    <span className="wl-quad-box">
      <span
        className={className ? `wl-quad ${className}` : 'wl-quad'}
        data-layout={layout}
        data-tone={tone}
      >
        {parts.map((g) => (
          <span key={g.id} className="wl-quad-group">
            {g.cells.map((c) => (
              <span key={c.id} className="wl-quad-ch" data-kind={c.digit ? 'digit' : 'letter'}>
                {c.ch}
              </span>
            ))}
          </span>
        ))}
      </span>
    </span>
  );
}
