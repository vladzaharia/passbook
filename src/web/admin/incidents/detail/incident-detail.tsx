import { CircleCheck, Pencil } from 'lucide-react';
import { useState } from 'react';
import { INCIDENT_DETAIL, INCIDENT_PAGE } from '@/shared/copy/incidents.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { isApiError } from '@/web/lib/errors.ts';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import { platformPath } from '@/web/lib/scope.ts';
import {
  Banner,
  Button,
  detailError,
  PageHeader,
  SkeletonDetail,
  TwoPane,
  useNow,
} from '@/web/ui/index.ts';
import { AudienceChip, ComponentChip, ImpactPill, StatusPill } from '../pills.tsx';
import { type AdminIncident, useIncident, useResolveIncident } from '../queries.ts';
import { Composer } from './composer.tsx';
import { ResolveDialog, TitleDialog } from './dialogs.tsx';
import { FactsCard, WithdrawCard } from './facts.tsx';
import {
  type Closures,
  canEditTitle,
  isOpen,
  NO_CLOSURES,
  type OnRefused,
  type Scope,
} from './rules.ts';
import { UpdatesCard } from './updates.tsx';
import { WhereItShows } from './where-it-shows.tsx';

const crumb = { label: INCIDENT_PAGE.title, to: platformPath('/incidents') };

/** One incident: post updates, see where it shows, edit, resolve or withdraw it. */
export function IncidentDetail({ id }: { id: string }) {
  const detail = useIncident(id);
  const now = useNow();
  if (detail.isPending) return <SkeletonDetail label={INCIDENT_DETAIL.loading} />;
  if (detail.isError)
    return detailError(detail, {
      entity: 'incident',
      to: crumb.to,
      header: (
        <PageHeader
          title={INCIDENT_DETAIL.crumb}
          breadcrumbs={[crumb, { label: INCIDENT_DETAIL.crumb }]}
        />
      ),
    });
  return <Loaded incident={detail.data} now={now} reload={() => void detail.refetch()} />;
}

function StateLine({ incident, titleOpen }: { incident: AdminIncident; titleOpen: boolean }) {
  const at = (ms: number) => formatDateTimeIn(ms, DEFAULT_TIME_ZONE);
  if (incident.withdrawnAt !== null)
    return (
      <Banner tone="read-only" className="mb-4 rounded-lg border">
        {INCIDENT_DETAIL.banner.withdrawn(at(incident.withdrawnAt))}
      </Banner>
    );
  if (incident.resolvedAt !== null)
    return (
      <Banner tone="incident-resolved" className="mb-4 rounded-lg border">
        {INCIDENT_DETAIL.banner.resolved(at(incident.resolvedAt), titleOpen)}
      </Banner>
    );
  return null;
}

function Loaded({
  incident,
  now,
  reload,
}: {
  incident: AdminIncident;
  now: number;
  reload: () => void;
}) {
  // A closed edit stays closed for the life of the page, whatever the clock says.
  const [closed, setClosed] = useState<Closures>(NO_CLOSURES);
  const onRefused: OnRefused = (cause, scope?: Scope) => {
    if (scope && isApiError(cause) && cause.code === 'INCIDENT_EDIT_CLOSED')
      setClosed((c) =>
        'title' in scope
          ? { ...c, title: true }
          : { ...c, updates: new Set([...c.updates, scope.updateId]) },
      );
    reload();
  };
  const [resolving, setResolving] = useState(false);
  const [titling, setTitling] = useState(false);
  const resolve = useResolveIncident();
  const open = isOpen(incident);
  const withdrawn = incident.withdrawnAt !== null;
  return (
    <>
      <PageHeader
        title={incident.title}
        className={withdrawn ? '[&_h1]:text-fg-muted [&_h1]:line-through' : undefined}
        breadcrumbs={[crumb, { label: incident.title }]}
        meta={
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status={withdrawn ? 'withdrawn' : incident.status} />
            <ImpactPill impact={incident.impact} />
            <AudienceChip audience={incident.audience} orgCount={incident.orgs.length} />
            <ComponentChip component={incident.component} />
          </div>
        }
        actions={
          <>
            {open ? (
              <Button
                variant="outline"
                iconStart={<CircleCheck />}
                onClick={() => setResolving(true)}
              >
                {INCIDENT_DETAIL.resolve}
              </Button>
            ) : null}
            {canEditTitle(incident, now, closed) ? (
              <Button variant="outline" iconStart={<Pencil />} onClick={() => setTitling(true)}>
                {INCIDENT_DETAIL.editTitle}
              </Button>
            ) : null}
          </>
        }
      />
      <StateLine incident={incident} titleOpen={canEditTitle(incident, now, closed)} />
      <TwoPane
        aside={
          <div className="flex flex-col gap-4">
            <FactsCard incident={incident} now={now} closed={closed} onRefused={onRefused} />
            <WithdrawCard incident={incident} onRefused={onRefused} />
          </div>
        }
      >
        <div className="flex flex-col gap-4">
          {open ? <Composer incident={incident} onRefused={onRefused} /> : null}
          <UpdatesCard incident={incident} now={now} closed={closed} onRefused={onRefused} />
          <WhereItShows incident={incident} now={now} />
        </div>
      </TwoPane>
      <ResolveDialog
        open={resolving}
        onOpenChange={setResolving}
        onRefused={onRefused}
        submit={(body) => resolve.mutateAsync({ id: incident.id, ...(body ? { body } : {}) })}
      />
      <TitleDialog
        open={titling}
        onOpenChange={setTitling}
        onRefused={onRefused}
        incident={incident}
      />
    </>
  );
}
