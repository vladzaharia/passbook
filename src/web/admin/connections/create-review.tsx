import {
  Building2,
  CalendarClock,
  LayoutTemplate,
  Link2,
  Mail,
  PencilLine,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import type { z } from 'zod';
import type { ConnectorInfoSchema } from '@/shared/contracts/connections.ts';
import { connectorIcon } from '../../lib/connector-icons.ts';
import type { ReviewConsequence, WizardReviewSection } from '../../ui/wizard/wizard-review.tsx';
import type { CreateStepId } from './create-wizard-steps.ts';
import { MODE_LABEL } from './labels.ts';
import { type Lifecycle, scheduled } from './lifecycle-fields.tsx';
import { directionSummary } from './review-sync.tsx';
import { readOnly } from './sync-rules-step.tsx';

type Connector = z.infer<typeof ConnectorInfoSchema>;

const ON_MISSING = { keep: 'Keep the pass', flag: 'Flag the pass', void: 'Void the pass' };

export interface CreateReview {
  orgName: string;
  info: Connector | undefined;
  name: string;
  life: Lifecycle;
  templateName: string | undefined;
  mapping: Record<string, unknown>;
  defaultMinutes: number | undefined;
  upload: boolean;
  outbound: boolean;
  objects: readonly string[];
  /** The sender's name when the webhook goes on to its other side. */
  provider: string | undefined;
}

/** When passes issue, as the tail of a sentence ("every 15 min", "on each delivery"). */
export function issueWhen(r: Pick<CreateReview, 'life' | 'defaultMinutes' | 'upload'>): string {
  if (r.upload) return 'when you apply a file';
  const minutes =
    r.life.intervalMinutes.trim() || (r.defaultMinutes ? String(r.defaultMinutes) : '');
  if (scheduled(r.life.mode) && minutes) return `every ${minutes} min`;
  return r.life.mode === 'webhook' ? 'on each delivery' : 'when you sync';
}

export function reviewSections(r: CreateReview): WizardReviewSection<CreateStepId>[] {
  const Icon = connectorIcon(r.info?.type ?? '');
  const minutes =
    r.life.intervalMinutes.trim() || (r.defaultMinutes ? String(r.defaultMinutes) : '');
  const inbound = readOnly(r.info);
  const sections: WizardReviewSection<CreateStepId>[] = [
    {
      id: 'connector',
      title: 'Source',
      rows: [
        { icon: Icon, title: r.info?.displayName ?? '—', line: 'Source' },
        { icon: Building2, title: r.orgName, line: 'Organization' },
      ],
    },
    { id: 'config', title: 'Connect', rows: [{ icon: PencilLine, title: r.name, line: 'Name' }] },
  ];
  if (r.objects.length > 0)
    sections.push({
      id: 'objects',
      title: 'Objects',
      rows: [{ icon: Link2, title: r.objects.join(', '), mono: true }],
    });
  sections.push(
    {
      id: 'mapping',
      title: 'Mapping',
      rows: r.templateName
        ? [{ icon: LayoutTemplate, title: r.templateName, line: 'Template' }]
        : [],
      items: Object.entries(r.mapping).map(([field, entry]) => ({
        label: field,
        value: String((entry as { from?: unknown }).from ?? ''),
        mono: true,
      })),
    },
    {
      id: 'rules',
      title: 'Sync rules',
      items: [
        { label: 'Fields', value: directionSummary(r.mapping) },
        { label: 'Conflicts', value: inbound ? 'Not used' : 'Master per field wins' },
        { label: 'Outbound', value: !inbound && r.outbound ? 'On' : 'Off' },
      ],
    },
    {
      id: 'lifecycle',
      title: 'Issuing',
      items: [
        { label: 'Mode', value: r.upload ? 'On apply' : MODE_LABEL[r.life.mode] },
        ...(scheduled(r.life.mode) && minutes
          ? [{ label: 'Interval', value: `Every ${minutes} min` }]
          : []),
        { label: 'Holder email', value: r.life.holderEmailField || null, mono: true },
        { label: 'New records', value: r.life.autoCreate ? 'Create passes' : 'Off' },
        { label: 'Email new passes', value: r.life.autoEmail ? 'On' : 'Off' },
        { label: 'Missing records', value: ON_MISSING[r.life.onMissing] },
      ],
    },
  );
  return sections;
}

/** When records start to arrive, as a sentence; a webhook source has none of its own. */
export function syncLine(r: Pick<CreateReview, 'life' | 'defaultMinutes' | 'upload'>) {
  if (r.upload) return 'The first file applies now.';
  if (r.life.mode === 'webhook') return undefined;
  if (r.life.mode === 'manual' || r.life.mode === 'snapshot') return 'Sync runs when you start it.';
  const minutes =
    r.life.intervalMinutes.trim() || (r.defaultMinutes ? String(r.defaultMinutes) : '');
  return `The first sync runs now, then ${minutes ? `every ${minutes} min` : 'on a schedule'}.`;
}

export function passLine(r: Pick<CreateReview, 'life' | 'defaultMinutes' | 'upload'>) {
  return r.life.autoCreate
    ? `New records create passes ${issueWhen(r)}${r.life.autoEmail ? ' and email them' : ''}.`
    : 'New records do not create passes.';
}

/** What Create does, one line each: what starts, and what reaches passes. Never repeats a band. */
export function reviewConsequences(r: CreateReview): ReviewConsequence[] {
  const out: ReviewConsequence[] = [];
  const sync = syncLine(r);
  if (r.provider)
    out.push({
      icon: Link2,
      text: `Next, add the webhook in ${r.provider}. Nothing is issued until its first event.`,
    });
  else {
    if (r.info?.capabilities.auth === 'oauth2')
      out.push({ icon: UserCheck, text: `You sign in to ${r.info.displayName} next.` });
    if (sync) out.push({ icon: CalendarClock, text: sync });
  }
  out.push({ icon: r.life.autoEmail ? Mail : Sparkles, text: passLine(r) });
  return out;
}
