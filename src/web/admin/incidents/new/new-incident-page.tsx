import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { INCIDENT_AUDIENCE, INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';
import { NOTICE_IMPACT } from '@/shared/copy/notices.ts';
import { isApiError } from '@/web/lib/errors.ts';
import {
  Breadcrumbs,
  toast,
  UnsavedChangesDialog,
  useUnsavedChangesGuard,
  useWizard,
  WizardFrame,
  type WizardStepDef,
} from '@/web/ui/index.ts';
import { componentLabel } from '../labels.ts';
import { incidentKeys, useOpenIncident } from '../queries.ts';
import { PreviewStage } from './preview-stage.tsx';
import { StepAudience } from './step-audience.tsx';
import { StepIncident } from './step-incident.tsx';
import { draftSurfaces, StepReview } from './step-review.tsx';
import { StepStart } from './step-start.tsx';
import { activeRefusal, toBody, useIncidentForm, validate } from './use-incident-form.ts';

type StepId = 'start' | 'incident' | 'audience' | 'review';

const FIELD_STEP = {
  title: 'incident',
  note: 'incident',
  component: 'incident',
  impact: 'incident',
  status: 'incident',
  audience: 'audience',
  'audience.orgIds': 'audience',
} as const;

export function NewIncidentPage() {
  const navigate = useNavigate();
  const form = useIncidentForm();
  const open = useOpenIncident();
  const queryClient = useQueryClient();
  const [created, setCreated] = useState<string>();
  const [now] = useState(() => Date.now());
  const { draft } = form;
  const refusal = activeRefusal(draft, form.refusal);
  const errors = validate(draft, refusal);
  const guard = useUnsavedChangesGuard(form.dirty && !created);

  // Leaving waits for the render that clears the guard.
  useEffect(() => {
    if (created)
      void navigate({
        to: '/admin/platform/incidents/$incidentId',
        params: { incidentId: created },
      });
  }, [created, navigate]);

  const component = componentLabel(toBody(draft).component ?? null);
  const steps: WizardStepDef<StepId>[] = [
    { id: 'start', ...W.steps.start },
    {
      id: 'incident',
      ...W.steps.incident,
      summary: draft.title.trim()
        ? W.summary.incident(NOTICE_IMPACT[draft.impact], component)
        : undefined,
    },
    {
      id: 'audience',
      ...W.steps.audience,
      summary:
        draft.audience === 'all'
          ? INCIDENT_AUDIENCE.all
          : INCIDENT_AUDIENCE.orgs(draft.orgs.length),
    },
    { id: 'review', ...W.steps.review },
  ];

  const w = useWizard<StepId>({
    steps,
    errors,
    hints: {
      incident: refusal ? W.refused.hint[refusal.field] : W.hint.incident,
      audience: W.hint.audience,
    },
    fieldStep: FIELD_STEP,
    onFinish: async () => {
      try {
        const incident = await open.mutateAsync(toBody(draft));
        // The detail page opens on this incident, not on a skeleton.
        queryClient.setQueryData(incidentKeys.detail(incident.id), incident);
        toast.success(W.opened);
        setCreated(incident.id);
      } catch (cause) {
        if (isApiError(cause) && cause.code === 'INCIDENT_NAMES_ORG') {
          const field = cause.fields.note ? 'note' : 'title';
          form.setRefusal({
            title: draft.title,
            note: draft.note,
            field,
            message: cause.fields[field] ?? cause.message,
          });
          return;
        }
        throw cause;
      }
    },
  });

  const surfaces = draftSurfaces(draft, now);
  const toList = () => void navigate({ to: '/admin/platform/incidents' });

  return (
    <>
      <Breadcrumbs
        className="mb-3"
        items={[{ label: W.crumb, to: '/admin/platform/incidents' }, { label: W.title }]}
      />
      <WizardFrame
        title={W.title}
        wizard={w}
        finishLabel={W.open}
        onCancel={toList}
        asideLabel={W.preview.label}
        aside={
          <PreviewStage
            surfaces={surfaces}
            dismissible={surfaces.dismissible}
            title={draft.title.trim() || W.title}
            status={draft.status}
            impact={draft.impact}
            updatedAt={now}
            text={draft.note.trim()}
          />
        }
      >
        {w.id === 'start' ? <StepStart form={form} /> : null}
        {w.id === 'incident' ? <StepIncident form={form} errors={w.errors} /> : null}
        {w.id === 'audience' ? <StepAudience form={form} errors={w.errors} /> : null}
        {w.id === 'review' ? (
          <StepReview draft={draft} refusal={refusal} now={now} onEdit={w.go} />
        ) : null}
      </WizardFrame>
      <UnsavedChangesDialog blocker={guard} />
    </>
  );
}
