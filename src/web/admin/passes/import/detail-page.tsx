import { Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import type { PassImportDto } from '@/shared/contracts/pass-imports.ts';
import { IMPORT_COPY as C } from '@/shared/copy/imports.ts';
import { STATE_COPY } from '@/shared/copy/states.ts';
import { OrgChooser } from '@/web/ui/layout/org-chooser.tsx';
import { useOrgScope } from '../../../lib/org-filter.tsx';
import { orgPath } from '../../../lib/scope.ts';
import {
  Badge,
  Button,
  Card,
  CardBody,
  PageHeader,
  Skeleton,
  StateView,
} from '../../../ui/index.ts';
import {
  type LocalOperationDef,
  OperationProgress,
  useLocalOperation,
} from '../../../ui/operation/index.ts';
import { QueryFailed } from '../../../ui/query-failed.tsx';
import { useOrgTimeZone } from '../../settings/use-org-time-zone.ts';
import { useImport } from './api.ts';
import { CheckStep } from './check-step.tsx';
import { takeFresh } from './fresh.ts';
import { ImportBar, ImportWizard, useImportSummary } from './import-wizard.tsx';
import { MatchStep } from './match-step.tsx';
import { ImportResults } from './results.tsx';
import { stateBadge } from './state-tone.ts';
import { STEP } from './steps.ts';

const CHECK_DEF: LocalOperationDef = {
  kind: 'import.check',
  title: 'Check import',
  steps: [{ key: 'check', label: 'Check rows', active: C.match.checking }],
};

/** The check is one request with no status of its own: one running step until the state moves on. */
function Checking({
  imp,
  onStep,
  orgId,
}: {
  imp: PassImportDto;
  onStep: (step: number) => void;
  orgId: string;
}) {
  const { operation, driver } = useLocalOperation(CHECK_DEF, useOrgTimeZone(orgId));
  const summary = useImportSummary(imp, orgId);
  useEffect(() => driver.step('check'), [driver]);
  const cancel = () => onStep(STEP.source);
  return (
    <ImportWizard
      index={STEP.check}
      summary={summary}
      onStep={onStep}
      onCancel={cancel}
      locked
      imp={imp}
      bar={<ImportBar label="Next" blocked onCancel={cancel} onNext={undefined} />}
    >
      <Card>
        <CardBody>
          <OperationProgress operation={operation} />
        </CardBody>
      </Card>
    </ImportWizard>
  );
}

/** One import, by state: match, check, issue and results, on one wizard frame. */
export function ImportDetailPage({ importId }: { importId: string }) {
  const navigate = useNavigate();
  const { orgId, membership } = useOrgScope();
  const query = useImport(importId, orgId);
  const [editing, setEditing] = useState(() => takeFresh(importId));
  const imp = query.data;
  const canSync = membership?.capabilities.includes('integrations:manage') ?? false;
  const canOperate = membership?.capabilities.includes('passes:operate') ?? false;
  const source = () => orgId && void navigate({ href: orgPath(orgId, '/passes/import') });
  const goto = (step: number) => {
    if (step === STEP.source) source();
    else setEditing(step === STEP.match);
  };

  if (!orgId) return <OrgChooser title={C.chooseOrg} />;
  let body = <Skeleton className="h-64" />;
  // Each step brings the wizard frame, whose h1 is the page title; the rest wear the page header.
  let framed = false;
  if (query.isError)
    body = <QueryFailed subject="import" error={query.error} onRetry={() => query.refetch()} />;
  else if (imp) {
    if (imp.state === 'expired' || imp.state === 'discarded')
      body = (
        <StateView
          art="torn"
          title={C.results.gone}
          action={
            <Button asChild variant="outline">
              <Link to={orgPath(orgId, '/passes/import')}>{C.results.startAgain}</Link>
            </Button>
          }
        />
      );
    else if (imp.state === 'checking') {
      framed = true;
      body = <Checking imp={imp} onStep={goto} orgId={orgId} />;
    } else if (
      imp.state === 'committing' ||
      ((imp.state === 'done' || imp.state === 'failed') && imp.progress)
    ) {
      framed = true;
      body = <ImportResults imp={imp} orgId={orgId} canSync={canSync} canOperate={canOperate} />;
    } else if ((imp.state === 'ready' || imp.state === 'stale') && !editing) {
      framed = true;
      body = (
        <CheckStep
          imp={imp}
          orgId={orgId}
          canOperate={canOperate}
          onStep={goto}
          onDiscarded={source}
        />
      );
    } else if (!canOperate)
      body = <StateView state="no-access" art="lock" title={STATE_COPY.forbidden} />;
    else {
      framed = true;
      body = (
        <MatchStep
          key={editing ? 'edit' : imp.state}
          imp={imp}
          orgId={orgId}
          onChecked={() => setEditing(false)}
          onStep={goto}
        />
      );
    }
  }

  if (framed) return body;
  return (
    <>
      <PageHeader
        title={imp?.source.name ?? 'Import'}
        breadcrumbs={[
          { label: 'Passes', to: orgId ? orgPath(orgId, '/passes') : '/admin/passes' },
          {
            label: 'Import',
            to: orgId ? orgPath(orgId, '/passes/import') : '/admin/passes/import',
          },
          { label: imp?.source.name ?? 'Import' },
        ]}
        meta={imp ? <Badge tone={stateBadge(imp).tone}>{stateBadge(imp).label}</Badge> : undefined}
      />
      {body}
    </>
  );
}
