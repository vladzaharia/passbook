import { figureSlots } from '../live/customer-draft.ts';

/** An amount under review: the words and the figure, whose digits roll when they change. */
export function Draft({
  draft,
  leaving,
}: {
  draft: { label: string; value: string };
  leaving?: boolean | undefined;
}) {
  return (
    <h1
      className="cstage-draft"
      data-testid="customer-draft"
      aria-atomic="true"
      {...(leaving ? { 'data-leaving': '' } : {})}
    >
      {draft.label ? (
        <span className="cstage-draft-label" aria-hidden="true">
          {draft.label}{' '}
        </span>
      ) : null}
      <span className="sr-only">{`${draft.label} ${draft.value}`.trim()}</span>
      <span className="cstage-draft-figure" aria-hidden="true">
        {figureSlots(draft.value).map(({ char, slot }) => (
          <span key={`${slot}-${char}`} className="cstage-digit">
            {char}
          </span>
        ))}
      </span>
    </h1>
  );
}
