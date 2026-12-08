import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ScanSetupCheck, ScanSetupPreset } from '@/shared/contracts/scan-setup-intent.ts';
import { hasErrors } from '@/shared/scan-setup-checks.ts';
import { planScanSetup } from '@/shared/scan-setup-plan.ts';
import { useOrgScope } from '@/web/lib/org-filter.tsx';
import { useDocumentTitle } from '@/web/lib/route-focus.tsx';
import {
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  useWizard,
  WizardFrame,
} from '@/web/ui/index.ts';
import { Breadcrumbs } from '@/web/ui/page-header.tsx';
import { useOrgPlan } from '../../plan/queries.ts';
import { useEntitlementsRead } from '../plan-gate.ts';
import { scanningKeys } from '../queries.ts';
import { applySetup } from './api.ts';
import { DoorSummary } from './door-summary.tsx';
import { type Draft, initialDraft, isPreset, type Layout, type StepId } from './draft.ts';
import { useSetupFacts } from './facts.ts';
import { applyFix, promotable, toIntent } from './intent.ts';
import { PresetTiles } from './preset-tiles.tsx';
import { ReviewChecks, reviewConsequences, reviewSections } from './review-step.tsx';
import { setupResult } from './setup-result.tsx';
import { AdmitsStep } from './steps/admits-step.tsx';
import { DevicesStep } from './steps/devices-step.tsx';
import { ScannersStep } from './steps/scanners-step.tsx';
import { WhenStep } from './steps/when-step.tsx';
import { WhereStep } from './steps/where-step.tsx';
import { setupErrors, setupSteps } from './steps-model.ts';
import { deviceMeter, deviceNames, directionsOf, doorLines, plural } from './summary.ts';
import { useSetupPreview } from './use-preview.ts';

const crumbs = (orgId: string) => [
  { label: 'Scanning', to: `/admin/o/${orgId}/scanning` },
  { label: 'Set up' },
];

function Body({
  orgId,
  preset,
  fromTemplate,
  facts,
  layout,
}: {
  orgId: string;
  preset: ScanSetupPreset;
  fromTemplate: string | undefined;
  facts: ReturnType<typeof useSetupFacts>;
  layout: (layout: Layout) => boolean;
}) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const { ctx } = facts;
  const [draft, setDraft] = useState<Draft>(() =>
    initialDraft(preset, facts.timeZone, fromTemplate ?? null, {
      templates: ctx.templates.length,
      activeStaff: ctx.staff.filter((m) => m.active).length,
      layout,
    }),
  );
  const first = useRef(JSON.stringify(draft));
  const [reviewing, setReviewing] = useState(false);
  const [paired, setPaired] = useState<ReadonlySet<string>>(new Set());
  const [saved, setSaved] = useState(false);
  const onPaired = useCallback(
    (id: string) => setPaired((p) => (p.has(id) ? p : new Set(p).add(id))),
    [],
  );
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const intent = useMemo(() => toIntent(draft, orgId), [draft, orgId]);
  const local = useMemo(() => {
    const r = planScanSetup(intent, ctx);
    return r.ok ? r.plan : undefined;
  }, [intent, ctx]);
  // One key per body: a retry of the same answers replays, new answers make a new request.
  const sent = useRef<{ body: string; key: string } | undefined>(undefined);
  const apply = useMutation({
    // The PINs live only while Done is on screen.
    gcTime: 0,
    mutationFn: () => {
      const body = JSON.stringify(intent);
      if (sent.current?.body !== body) sent.current = { body, key: crypto.randomUUID() };
      return applySetup(intent, sent.current.key);
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: scanningKeys.all }),
        client.invalidateQueries({ queryKey: ['orgs', 'plan', orgId] }),
      ]),
  });

  const directions = directionsOf(draft, local);
  const lines = doorLines(draft, ctx, local);
  const preview = useSetupPreview(intent, reviewing && !apply.data);
  const checks = preview.data?.plan.checks ?? [];
  const reviewProblem =
    !reviewing || preview.isPending
      ? 'Checking…'
      : preview.error
        ? 'Could not check the plan.'
        : hasErrors(checks)
          ? `Fix ${plural(checks.filter((c) => c.level === 'error').length, 'error')}`
          : undefined;
  const plan = useOrgPlan(orgId).data;
  const meter = deviceMeter(plan, draft.devices.length);
  const errors = setupErrors(
    draft,
    reviewProblem,
    meter && meter.used > meter.limit ? 'Remove a device or upgrade.' : undefined,
  );
  const wizard = useWizard({
    steps: setupSteps(draft, lines),
    errors,
    hints: Object.fromEntries(
      Object.entries(errors).map(([k, v]) => [k, Object.values(v ?? {})[0]]),
    ),
    fieldStep: {},
    onFinish: async () => {
      await apply.mutateAsync();
    },
  });
  const onReview = wizard.id === 'review';
  useEffect(() => {
    setReviewing(onReview);
  }, [onReview]);
  // The furthest step opened; later door lines read dimmed.
  const reached = wizard.steps.reduce((at, s, i) => (s.state === 'todo' ? at : i), 0);
  const stepIndex = (id: StepId) => wizard.steps.findIndex((s) => s.id === id);

  const namesFor = (c: ScanSetupCheck) => ({
    ...(c.fix?.kind === 'device_direction'
      ? { device: deviceNames(draft)[Number(c.fix.device.split('-').at(-1)) - 1] ?? '' }
      : {}),
    ...(c.fix?.kind === 'add_staff' && promotable(draft)
      ? { person: promotable(draft)?.name ?? '' }
      : {}),
  });
  const fix = (c: ScanSetupCheck) => {
    if (!c.fix) return;
    // A new Manager has no name yet: the person types it on Who scans.
    const unnamed = c.fix.kind === 'add_staff' && !promotable(draft);
    setDraft((d) => (c.fix ? applyFix(d, c.fix) : d));
    if (unnamed) wizard.go('scanners');
  };

  const zone = draft.timeZone;
  const result = apply.data
    ? setupResult({
        result: apply.data,
        paired,
        onPaired,
        saved,
        onSaved: () => setSaved(true),
        zone,
        onOpen: (sessionId) =>
          void navigate({
            to: '/admin/o/$orgId/scanning/sessions/$sessionId',
            params: { orgId, sessionId },
            ignoreBlocker: true,
          }),
      })
    : undefined;
  const guard = useUnsavedChangesGuard(!apply.data && JSON.stringify(draft) !== first.current);
  useDocumentTitle('Set up scanning');

  return (
    <>
      <Breadcrumbs items={crumbs(orgId)} className="-mb-2" />
      <WizardFrame
        title="Set up scanning"
        wizard={wizard}
        finishLabel="Set up"
        onCancel={() => void navigate({ to: '/admin/o/$orgId/scanning', params: { orgId } })}
        busy={apply.isPending}
        aside={
          <DoorSummary name={draft.name} lines={lines} reached={reached} stepIndex={stepIndex} />
        }
        asideLabel="Door"
        asideQuiet
        review={{
          step: 'review',
          onEdit: wizard.go,
          sections: reviewSections(draft, lines),
          consequences: reviewConsequences(draft),
          preview: (
            <ReviewChecks
              preview={preview}
              timeZone={draft.timeZone}
              onZone={(timeZone) => set({ timeZone })}
              onFix={fix}
              namesFor={namesFor}
            />
          ),
        }}
        result={result}
      >
        {wizard.id === 'where' ? <WhereStep draft={draft} set={set} ctx={ctx} /> : null}
        {wizard.id === 'admits' ? <AdmitsStep draft={draft} set={set} ctx={ctx} /> : null}
        {wizard.id === 'when' ? <WhenStep draft={draft} set={set} ctx={ctx} /> : null}
        {wizard.id === 'scanners' ? <ScannersStep draft={draft} set={set} ctx={ctx} /> : null}
        {wizard.id === 'devices' ? (
          <DevicesStep
            draft={draft}
            set={set}
            ctx={ctx}
            layout={layout}
            directions={directions}
            orgId={orgId}
            meter={meter}
            planName={
              plan?.preset && plan.label ? { id: plan.preset, name: plan.label } : undefined
            }
          />
        ) : null}
      </WizardFrame>
      <UnsavedChangesDialog blocker={guard} />
    </>
  );
}

/**
 * Guided setup: five questions, Review, then Done. Without a preset in the URL it asks which one
 * first. Needs manage rights; the answers load from the same admin APIs the tabs use.
 */
export function SetupWizard({
  preset,
  fromTemplate,
}: {
  preset: string | undefined;
  fromTemplate: string | undefined;
}) {
  const scope = useOrgScope();
  const orgId = scope.orgId;
  const allowed = Boolean(orgId && scope.membership?.capabilities.includes('scanning:manage'));
  if (scope.isLoading) return <p role="status">Loading setup…</p>;
  if (scope.isError) return <ErrorState error={scope.error} onRetry={() => scope.refetch()} />;
  if (!orgId || !allowed) return <EmptyState art="lock" title="You can't set up scanning here" />;
  return (
    <Facts
      orgId={orgId}
      preset={isPreset(preset) ? preset : undefined}
      fromTemplate={fromTemplate}
    />
  );
}

function Facts({
  orgId,
  preset,
  fromTemplate,
}: {
  orgId: string;
  preset: ScanSetupPreset | undefined;
  fromTemplate: string | undefined;
}) {
  const facts = useSetupFacts(orgId);
  const own = useEntitlementsRead(orgId);
  if (!preset)
    return (
      <>
        <PageHeader title="Set up scanning" breadcrumbs={crumbs(orgId)} />
        <PresetTiles orgId={orgId} />
      </>
    );
  if (facts.error)
    return <ErrorState error={facts.error} subject="scanning" onRetry={facts.retry} />;
  if (!facts.ready || !facts.zoneReady || !own.settled)
    return (
      <>
        <PageHeader title="Set up scanning" breadcrumbs={crumbs(orgId)} />
        <Skeleton className="h-64" aria-label="Loading setup" role="status" />
      </>
    );
  return (
    <Body
      key={`${orgId}:${preset}:${fromTemplate ?? ''}`}
      orgId={orgId}
      preset={preset}
      fromTemplate={fromTemplate}
      facts={facts}
      layout={(l) =>
        l === 'operator'
          ? own.has('scanning.desk')
          : l === 'customer'
            ? own.has('scanning.display')
            : true
      }
    />
  );
}
