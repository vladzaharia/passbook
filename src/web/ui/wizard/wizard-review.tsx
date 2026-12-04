import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '../button.tsx';
import { KeyValue, type KeyValueItem } from '../key-value.tsx';
import { type ReviewRow, ReviewRowView } from './review-row.tsx';

export type { ReviewRow } from './review-row.tsx';

export interface WizardReviewSection<Id extends string = string> {
  /** The step's id: `onEdit` gets it. */
  id: Id;
  /** The step's rail title. */
  title: string;
  /** The default: icon rows. */
  rows?: readonly ReviewRow[];
  /** Compact facts (a mapping, price lines), inside the band. */
  items?: readonly KeyValueItem[];
  /** False when the scope fixes it (the organization): no Edit. */
  edit?: false;
}

/** One line of the "What happens" box. */
export interface ReviewConsequence {
  icon: LucideIcon;
  text: ReactNode;
}

/** Everything the wizard will do, by step, each band with a way back to change it. */
export function WizardReview<Id extends string>({
  sections,
  onEdit,
  preview,
  consequences,
  level = 4,
}: {
  sections: readonly WizardReviewSection<Id>[];
  onEdit: (id: Id) => void;
  /** Above the sections: a still of the pass, say. */
  preview?: ReactNode;
  /** What it does once sent ("The key is shown once, after you create it."). */
  consequences?: readonly ReviewConsequence[] | undefined;
  /** The section title's heading level: 4 under a dialog's step heading, 3 under a page's. */
  level?: 3 | 4;
}) {
  const Title = level === 3 ? 'h3' : 'h4';
  return (
    <div className="flex flex-col gap-3">
      {preview}
      {sections.map((s) => (
        <section
          key={s.id}
          aria-label={s.title}
          className="overflow-hidden rounded-lg border border-border bg-surface-raised"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-sunken py-1.5 pr-2 pl-3">
            <Title className="text-xs font-semibold tracking-wider text-fg-muted uppercase">
              {s.title}
            </Title>
            {s.edit === false ? null : (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Edit ${s.title.toLowerCase()}`}
                onClick={() => onEdit(s.id)}
              >
                Edit
              </Button>
            )}
          </div>
          {s.rows?.length ? (
            <ul className="divide-y divide-border">
              {s.rows.map((row, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: rows are a fixed, unreordered list
                <ReviewRowView key={i} row={row} />
              ))}
            </ul>
          ) : null}
          {s.items?.length ? (
            <div className="p-3">
              <KeyValue items={s.items} />
            </div>
          ) : null}
        </section>
      ))}
      {consequences?.length ? (
        <div className="grid gap-2 rounded-lg border border-border bg-accent-subtle p-3 text-sm text-fg">
          {consequences.map((c, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: consequences are a fixed, unreordered list
            <p key={i} className="flex items-start gap-2.5">
              <c.icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent-fg" />
              <span>{c.text}</span>
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}
