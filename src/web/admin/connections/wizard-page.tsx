import type { ReactNode } from 'react';
import { useDocumentTitle } from '../../lib/route-focus.tsx';
import { Breadcrumbs, type Crumb } from '../../ui/page-header.tsx';

/** The crumbs above a wizard page; the frame's own h1 carries the title. */
export function WizardCrumbs({ title, crumbs }: { title: string; crumbs: readonly Crumb[] }) {
  useDocumentTitle(title);
  return <Breadcrumbs items={crumbs} className="mb-4" />;
}

/** A DoneView body: what the test proved, one fact per line, then any follow-on action. */
export function DoneFacts({ facts, children }: { facts: readonly string[]; children?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-3">
      <ul className="flex flex-col gap-1 text-sm text-fg-muted">
        {facts.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      {children}
    </div>
  );
}
