import { Check, Eye, Globe, Minus, PanelTop, ScanLine, UsersRound } from 'lucide-react';
import {
  INCIDENT_AUDIENCE,
  INCIDENT_SURFACE,
  INCIDENT_WIZARD as W,
} from '@/shared/copy/incidents.ts';
import { NOTICE_IMPACT, NOTICE_STATUS } from '@/shared/copy/notices.ts';
import { incidentSurfaces } from '@/shared/notices.ts';
import { Badge, Callout, type ReviewRow, WizardReview } from '@/web/ui/index.ts';
import { componentLabel } from '../labels.ts';
import { ImpactPill } from '../pills.tsx';
import { type IncidentDraft, type Refusal, toBody } from './use-incident-form.ts';

type StepId = 'start' | 'incident' | 'audience' | 'review';

export function draftSurfaces(d: IncidentDraft, now: number) {
  return incidentSurfaces(
    {
      audience: d.audience,
      component: d.component === 'all' ? null : d.component,
      impact: d.impact,
      resolvedAt: null,
      withdrawnAt: null,
    },
    now,
  );
}

const Verdict = ({ on, warn = false }: { on: boolean; warn?: boolean }) => (
  <Badge tone={on && warn ? 'warning' : 'neutral'}>
    {on ? <Check aria-hidden /> : <Minus aria-hidden />}
    {on ? W.review.yes : W.review.no}
  </Badge>
);

/** Where the incident will show, one line each, from `incidentSurfaces`. */
export function surfaceRows(d: IncidentDraft, now: number): { rows: ReviewRow[]; count: number } {
  const s = draftSurfaces(d, now);
  const why = W.review.why;
  const orgs = d.orgs.length;
  const banner = `${d.audience === 'all' ? why.bannerAll : why.bannerOrgs(orgs)}. ${
    s.dismissible ? why.dismissible : why.pinned
  }`;
  const component = componentLabel(toBody(d).component ?? null);
  return {
    count: [s.publicPage, s.consoleBanner, s.scanners].filter(Boolean).length,
    rows: [
      {
        icon: Globe,
        title: INCIDENT_SURFACE.publicPage,
        line: s.publicPage ? why.publicYes : why.publicNo,
        meta: <Verdict on={s.publicPage} warn />,
      },
      {
        icon: PanelTop,
        title: INCIDENT_SURFACE.consoleBanner,
        line: banner,
        meta: <Verdict on={s.consoleBanner} />,
      },
      {
        icon: ScanLine,
        title: INCIDENT_SURFACE.scanners,
        line: s.scanners ? why.scannersYes(component) : why.scannersNo,
        meta: <Verdict on={s.scanners} />,
      },
    ],
  };
}

/** What the server refused, in the words of board N2. */
export function refusalLine(r: Refusal, d: IncidentDraft): string {
  const match = /"(.+)"/.exec(r.message)?.[1];
  if (!match) return r.message;
  const only = d.orgs.length === 1 ? (d.orgs[0]?.name ?? null) : null;
  return W.refused.names(W.refused[r.field === 'note' ? 'update' : 'title'], match, only);
}

export function StepReview({
  draft,
  refusal,
  now,
  onEdit,
}: {
  draft: IncidentDraft;
  refusal: Refusal | null;
  now: number;
  onEdit: (id: StepId) => void;
}) {
  const { rows, count } = surfaceRows(draft, now);
  const R = W.review;
  const names = draft.orgs.map((o) => o.name).join(', ');
  const audience =
    draft.audience === 'all' ? INCIDENT_AUDIENCE.all : INCIDENT_AUDIENCE.orgs(draft.orgs.length);
  const section = (id: StepId, title: string, list: ReviewRow[], extra = {}) => (
    <WizardReview level={3} onEdit={onEdit} sections={[{ id, title, rows: list }]} {...extra} />
  );
  return (
    <div className="flex flex-col gap-3">
      {refusal ? <Callout tone="danger">{refusalLine(refusal, draft)}</Callout> : null}
      {section('incident', R.incident, [
        {
          title: draft.title.trim(),
          line: `${NOTICE_IMPACT[draft.impact]} · ${componentLabel(toBody(draft).component ?? null)}`,
          meta: <ImpactPill impact={draft.impact} />,
        },
      ])}
      {section('incident', R.update, [
        { title: NOTICE_STATUS[draft.status], line: draft.note.trim() },
      ])}
      {section('audience', R.audience, [
        {
          icon: draft.audience === 'all' ? Globe : UsersRound,
          title: audience,
          ...(draft.audience === 'orgs' ? { line: names } : {}),
        },
      ])}
      <WizardReview
        level={3}
        onEdit={onEdit}
        sections={[{ id: 'review', title: R.surfaces, rows, edit: false }]}
        consequences={[{ icon: Eye, text: R.line(count) }]}
      />
    </div>
  );
}
