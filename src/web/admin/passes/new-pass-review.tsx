import { FlaskConical, Mail, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { ENTITY } from '../../lib/entities.ts';
import { formatExpiry } from '../../lib/format.ts';
import { Callout, type ReviewConsequence, type WizardReviewSection } from '../../ui/index.ts';
import { PassChecks } from '../brand/pass-checks.tsx';
import type { StepId } from './new-pass-types.ts';
import { describeSchema, type FieldDef, type FormValues } from './schema-form/index.ts';

export const shown = (v: unknown, field?: FieldDef) => {
  if (v === undefined || v === '') return null;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v !== 'string') return JSON.stringify(v);
  const option = field?.options?.find((o) => o.value === v);
  if (option) return option.label;
  return field?.widget === 'datetime' ? formatExpiry(v) || v : v;
};

export interface ReviewFacts {
  /** The organization step is in this run's rail: its Edit goes back there. */
  orgEditable: boolean;
  org: string | undefined;
  mode: 'live' | 'test';
  template: string | undefined;
  hasRelease: boolean;
  schema: unknown;
  input: FormValues;
  email: string;
  send: boolean;
}

/** Review bands: a band per step with Edit back to it (the state is kept). */
export function reviewSections(f: ReviewFacts): WizardReviewSection<StepId>[] {
  const email = f.email.trim();
  const fields = describeSchema(f.schema)
    .flatMap((g) => g.fields)
    .filter((x) => x.required || shown(f.input[x.key], x) !== null);
  return [
    {
      id: 'org',
      title: 'Organization',
      // The scope names it: nothing to change here.
      ...(f.orgEditable ? {} : { edit: false as const }),
      rows: [
        {
          icon: ENTITY.org.icon,
          title: f.org,
          line: f.mode === 'test' ? 'Test mode' : 'Live mode',
        },
      ],
    },
    {
      id: 'template',
      title: 'Template',
      rows: [
        {
          icon: ENTITY.template.icon,
          title: f.template,
          ...(f.hasRelease ? { meta: 'Apple Wallet' } : {}),
        },
      ],
    },
    {
      id: 'details',
      title: 'Details',
      items: fields.map((x) => ({ id: x.key, label: x.label, value: shown(f.input[x.key], x) })),
    },
    {
      id: 'holder',
      title: 'Holder',
      rows: [
        {
          icon: email ? Mail : UserRound,
          title: email || 'No one yet',
          line: email ? (f.send ? 'Gets the pass by email' : 'Not emailed') : 'Add a holder later',
        },
      ],
    },
  ];
}

/** What creating does beyond the bands. */
export function reviewConsequences(f: ReviewFacts): ReviewConsequence[] {
  const email = f.email.trim();
  return [
    ...(f.send && email ? [{ icon: Mail, text: `${email} gets the pass by email.` }] : []),
    ...(f.mode === 'test' ? [{ icon: FlaskConical, text: 'Test mode: for trying out only.' }] : []),
  ];
}

/** Above the bands: the org's checks, the preview's warnings, and the pass as it will look. */
export function ReviewTop({
  setup,
  warnings: all,
  preview,
}: {
  /** The org's setup rows; `onFixed` reads the preview's warnings again once an image landed. */
  setup?: { orgId: string | undefined; templateId: string | undefined; onFixed: () => void };
  /** The preview's: missing branding and the org's checks get fix rows, the rest one line each. */
  warnings: readonly {
    code: string;
    severity: string;
    message: string;
    path?: string | undefined;
    fix?: { action: string } | undefined;
  }[];
  preview?: ReactNode;
}) {
  const warnings = all
    // The org's own Add support row says the same as BACK_CONTACT, so only one of them shows.
    .filter(
      (w) =>
        w.severity === 'warning' &&
        w.code !== 'PLATFORM_BRANDING' &&
        !(w.code === 'BACK_CONTACT' && setup?.orgId),
    )
    .map((w) => w.message);
  return (
    <div data-tour="np-review">
      {setup?.orgId ? (
        <PassChecks
          orgId={setup.orgId}
          templateId={setup.templateId}
          warnings={all}
          onFixed={setup.onFixed}
        />
      ) : null}
      {warnings.length > 0 ? (
        <Callout
          tone="warning"
          title={`${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`}
          items={warnings}
        />
      ) : null}
      {preview}
    </div>
  );
}
