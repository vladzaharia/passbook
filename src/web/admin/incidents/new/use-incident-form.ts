import { useState } from 'react';
import type { z } from 'zod';
import type {
  IncidentComponentSchema,
  IncidentImpactSchema,
  IncidentStatusSchema,
  OpenIncidentSchema,
} from '@/shared/contracts/status.ts';
import { INCIDENT_PRESETS } from '@/shared/copy/incident-presets.ts';
import { INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';

type Impact = z.infer<typeof IncidentImpactSchema>;
type Component = z.infer<typeof IncidentComponentSchema>;
export type OpenStatus = Exclude<z.infer<typeof IncidentStatusSchema>, 'resolved'>;
export type OpenBody = z.input<typeof OpenIncidentSchema>;

export const TITLE_MAX = 120;
export const NOTE_MAX = 600;
export const ORGS_MAX = 50;

export interface PickedOrg {
  id: string;
  name: string;
}

export interface IncidentDraft {
  start: string;
  title: string;
  note: string;
  /** `all` is the whole service. */
  component: Component | 'all';
  impact: Impact;
  status: OpenStatus;
  audience: 'all' | 'orgs';
  orgs: PickedOrg[];
}

export const BLANK = 'blank';

const EMPTY: IncidentDraft = {
  start: BLANK,
  title: '',
  note: '',
  component: 'all',
  impact: 'degraded',
  status: 'investigating',
  audience: 'all',
  orgs: [],
};

/** The server refused the text: it names an organization the audience cannot include. */
export interface Refusal {
  title: string;
  note: string;
  field: 'title' | 'note';
  message: string;
}

export type IncidentErrors = {
  start: Record<string, string | undefined>;
  incident: Record<string, string | undefined>;
  audience: Record<string, string | undefined>;
  review: Record<string, string | undefined>;
};

/** The refusal holds only while the text is the text it refused. */
export const activeRefusal = (d: IncidentDraft, r: Refusal | null) =>
  r && r.title === d.title && r.note === d.note ? r : null;

/** Blocking problems per step: a pure function of the draft. */
export function validate(d: IncidentDraft, refusal: Refusal | null): IncidentErrors {
  const incident: Record<string, string | undefined> = {};
  if (d.title.trim().length === 0) incident.title = W.error.title;
  if (d.note.trim().length === 0) incident.note = W.error.note;
  if (refusal) incident[refusal.field] = refusal.message;
  const audience: Record<string, string | undefined> = {};
  if (d.audience === 'orgs' && d.orgs.length === 0) audience.orgIds = W.error.orgs;
  if (d.orgs.length > ORGS_MAX) audience.orgIds = W.error.tooMany;
  return { start: {}, incident, audience, review: {} };
}

export function toBody(d: IncidentDraft): OpenBody {
  return {
    title: d.title.trim(),
    note: d.note.trim(),
    component: d.component === 'all' ? null : d.component,
    impact: d.impact,
    status: d.status,
    audience:
      d.audience === 'all' ? { kind: 'all' } : { kind: 'orgs', orgIds: d.orgs.map((o) => o.id) },
  };
}

export function useIncidentForm() {
  const [draft, setDraft] = useState<IncidentDraft>(EMPTY);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const patch = (next: Partial<IncidentDraft>) => setDraft((d) => ({ ...d, ...next }));

  /** A pick fills the title, component, impact and first update; all stay editable. */
  const pick = (id: string) => {
    const preset = INCIDENT_PRESETS.find((p) => p.id === id);
    if (!preset)
      return patch({ ...EMPTY, start: BLANK, audience: draft.audience, orgs: draft.orgs });
    patch({
      start: id,
      title: preset.title,
      note: preset.note,
      component: preset.component ?? 'all',
      impact: preset.impact,
    });
  };

  const dirty =
    draft.start !== BLANK ||
    draft.title !== '' ||
    draft.note !== '' ||
    draft.component !== 'all' ||
    draft.impact !== EMPTY.impact ||
    draft.status !== EMPTY.status ||
    draft.audience !== 'all' ||
    draft.orgs.length > 0;

  return { draft, patch, pick, dirty, refusal, setRefusal };
}

export type IncidentForm = ReturnType<typeof useIncidentForm>;
