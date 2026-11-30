import { Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { voidConfirm } from '../../../lib/confirms.ts';
import { selectionMovedConfirm } from '../../../lib/confirms-change.ts';
import { useOrgScope } from '../../../lib/org-filter.tsx';
import { orgPath } from '../../../lib/scope.ts';
import {
  Button,
  Callout,
  ConfirmDialog,
  Form,
  PageHeader,
  Skeleton,
  StateView,
  Wizard,
} from '../../../ui/index.ts';
import { ForbiddenPage } from '../../../ui/layout/error-pages.tsx';
import { QueryFailed } from '../../../ui/query-failed.tsx';
import { useImport } from '../import/api.ts';
import { BeforeAfter } from './before-after.tsx';
import { ChangeStep } from './change-step.tsx';
import { CHANGE_COPY as C } from './copy.ts';
import { HoldersStep } from './holders-step.tsx';
import type { ChangeKind } from './model.ts';
import { ReviewStep } from './review-step.tsx';
import { type ChangeSelection, canChangePasses, takeSelection, targetOf } from './selection.ts';
import { useChangeSteps } from './use-change-steps.ts';
import { useChangeWizard } from './use-change-wizard.ts';

export interface ChangeSearch {
  importId?: string | undefined;
  templateId?: string | undefined;
  kind?: ChangeKind | undefined;
  /** Opened from Tell holders: Notify starts on. */
  tell?: boolean | undefined;
}

/** Which passes, in a line: the source the run reads, so the person can see what it will touch. */
function whichOf(selection: ChangeSelection, templateName: string): string {
  if (selection.kind === 'ids') return C.which.ids(selection.ids.length);
  if (selection.kind === 'import') return C.which.import(selection.count);
  if (selection.kind === 'template') return C.which.template(templateName);
  return C.which.filter(selection.count, templateName);
}

function Wiz({
  orgId,
  orgName,
  selection,
  initial,
  tell,
}: {
  orgId: string;
  orgName: string;
  selection: ChangeSelection;
  initial: ChangeKind;
  tell: boolean;
}) {
  const navigate = useNavigate();
  const w = useChangeWizard(orgId, selection, initial, tell);
  const [askVoid, setAskVoid] = useState(false);
  const { kind } = w;
  const p = w.preview.data;
  const targeted = p?.targeted ?? 0;
  const loading = w.details.some((d) => d.isPending);
  const failed = w.details.find((d) => d.isError);
  const toList = () => void navigate({ href: orgPath(orgId, '/passes') });
  const which = whichOf(selection, w.details[0]?.data?.name ?? 'the template');
  /** The count the person selected is the one the run takes: a different one is confirmed first. */
  const run = async () => {
    if (!p) return;
    // Only a count that went up is news: a smaller one reads "N of M can change" on Review.
    if (selection.kind === 'filter' && p.targeted > selection.count) w.setDrift(p.targeted);
    else await w.submit(p.targeted);
  };
  const wiz = useChangeSteps(w, () => (kind === 'void' ? setAskVoid(true) : run()));
  const at = wiz.id;

  if (failed?.error)
    return <QueryFailed subject="template" error={failed.error} onRetry={() => failed.refetch()} />;
  if (loading) return <Skeleton className="h-64" />;
  // The create was rate limited. This is the kit's error card, in the viewport, with the wait; the
  // wizard (its step, fields and selection) is only hidden, and Retry sends the same call again.
  if (w.limited && w.refusal)
    return (
      <StateView
        state="failed"
        alert
        title={STATE_COPY.rateLimited}
        line={w.refusal}
        onRetry={() => (p ? w.submit(p.targeted) : undefined)}
        secondary={
          <Button variant="ghost" onClick={() => w.setLimited(null)}>
            Back to review
          </Button>
        }
      />
    );

  return (
    <>
      <Wizard
        {...wiz.frame}
        onCancel={toList}
        nextLabel={
          wiz.primary === 'finish'
            ? kind === 'void'
              ? C.review.void(targeted)
              : C.review.run(targeted)
            : wiz.primary === 'review'
              ? 'Review'
              : 'Next'
        }
        {...(wiz.primary === 'finish' && kind === 'void' ? { nextTone: 'danger' as const } : {})}
        busy={wiz.finishing || w.submitting}
        asideLabel="Before and after"
        aside={
          at !== 'review' ? (
            <BeforeAfter
              preview={p}
              waiting={w.patch !== null}
              empty="Pick what changes to see a pass."
            />
          ) : undefined
        }
      >
        <Form {...wiz.form} className="flex min-w-0 flex-col gap-6">
          {at === 'change' ? (
            <ChangeStep w={w} which={which} showErrors={Boolean(wiz.errors.fields)} />
          ) : null}
          {at === 'holders' ? (
            <HoldersStep w={w} org={{ id: orgId, name: orgName }} error={wiz.errors.message} />
          ) : null}
          {at === 'review' ? (
            <ReviewStep
              w={w}
              which={which}
              picked={selection.kind === 'filter' ? selection.count : undefined}
              onEdit={wiz.go}
            />
          ) : null}
          {w.refusal ? (
            <Callout
              tone="danger"
              actions={
                <Button size="sm" variant="outline" onClick={() => w.setRefusal(null)}>
                  Dismiss
                </Button>
              }
            >
              {w.refusal}
            </Callout>
          ) : null}
        </Form>
      </Wizard>
      <ConfirmDialog
        open={w.drift !== null}
        onOpenChange={(open) => !open && w.setDrift(null)}
        {...selectionMovedConfirm(w.drift ?? 0)}
        confirmDisabled={(w.drift ?? 0) === 0}
        onConfirm={async () => {
          const now = w.drift ?? 0;
          w.setDrift(null);
          await w.submit(now);
        }}
      />
      <ConfirmDialog
        open={askVoid}
        onOpenChange={setAskVoid}
        {...voidConfirm(targeted)}
        destructive
        onConfirm={() => {
          setAskVoid(false);
          void run();
        }}
      />
    </>
  );
}

/** The change wizard: Change, Tell holders, Review. The run page takes over from there. */
export function ChangePage({ search }: { search: ChangeSearch }) {
  const scope = useOrgScope();
  const orgId = !scope.isLoading && !scope.isError ? scope.orgId : undefined;
  const allowed = canChangePasses(scope.membership?.capabilities);
  const imported = useImport(search.importId ?? '', search.importId ? orgId : undefined);
  // An entry point's own target wins: a list hand-off left in the tab never replaces it.
  const explicit = Boolean(search.importId || search.templateId);
  const handed = useMemo(
    () => (orgId && !explicit ? takeSelection(orgId) : undefined),
    [orgId, explicit],
  );
  const candidate: ChangeSelection | undefined =
    handed ??
    (search.templateId
      ? { kind: 'template', templateId: search.templateId }
      : imported.data
        ? {
            kind: 'import',
            importId: imported.data.id,
            templateIds: [imported.data.templateId],
            ...(imported.data.counts
              ? { count: imported.data.counts.create + imported.data.counts.update }
              : {}),
          }
        : undefined);
  // A filter a run cannot take is refused, never widened to the template.
  const selection = candidate && targetOf(candidate) === null ? undefined : candidate;
  const header = (
    <PageHeader
      title={C.title}
      breadcrumbs={[
        { label: 'Passes', to: orgId ? orgPath(orgId, '/passes') : '/admin/passes' },
        { label: 'Change' },
      ]}
    />
  );
  let body: React.ReactNode;
  if (scope.isLoading) body = <Skeleton className="h-64" />;
  else if (scope.isError)
    body = (
      <QueryFailed subject="organization access" error={scope.error} onRetry={scope.refetch} />
    );
  else if (!orgId) return <OrgChooser />;
  else if (!allowed) return <ForbiddenPage />;
  else if (search.importId && imported.isError)
    body = (
      <QueryFailed subject="import" error={imported.error} onRetry={() => imported.refetch()} />
    );
  else if (search.importId && !selection) body = <Skeleton className="h-64" />;
  else if (!selection)
    body = (
      <StateView
        art="people"
        title={C.noSelection}
        action={
          <Button asChild variant="outline">
            <Link to={orgPath(orgId, '/passes')}>{C.toList}</Link>
          </Button>
        }
      />
    );
  else
    body = (
      <Wiz
        key={JSON.stringify(selection)}
        orgId={orgId}
        orgName={scope.membership?.orgName ?? 'Organization'}
        selection={selection}
        initial={search.kind ?? 'fields'}
        tell={search.tell === true}
      />
    );
  return (
    <>
      {header}
      {body}
    </>
  );
}
