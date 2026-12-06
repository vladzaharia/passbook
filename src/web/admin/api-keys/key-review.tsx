import {
  Ban,
  CalendarClock,
  Gauge,
  KeyRound,
  Network,
  ScanLine,
  ShieldCheck,
  TestTube2,
} from 'lucide-react';
import { formatDateTimeIn } from '@/web/lib/format.ts';
import { type ReviewRow, WizardReview, type WizardReviewSection } from '@/web/ui/index.ts';
import { ROLE_LABELS } from '@/web/ui/roles/index.ts';
import { useOrgTimeZone } from '../settings/use-org-time-zone.ts';
import { expiresAt } from './key-expiry.ts';
import { PLATFORM_KEY_NEVER, RATE_TIERS } from './key-kind-fields.ts';
import { scopeArea } from './key-presets.ts';
import { SCOPE_LABEL } from './queries.ts';
import type { KeyForm, StepId } from './use-key-form.ts';

/** One row per area, with the scopes in it. */
function accessRows(form: KeyForm): ReviewRow[] {
  if (form.role) return [{ icon: ShieldCheck, title: ROLE_LABELS[form.role], meta: 'Role' }];
  const byArea = new Map<string, string[]>();
  for (const s of form.scopes) {
    const area = scopeArea(s);
    byArea.set(area, [...(byArea.get(area) ?? []), SCOPE_LABEL[s] ?? s]);
  }
  return [...byArea].map(([area, labels]) => ({
    icon: ShieldCheck,
    title: area,
    line: labels.join(', '),
    meta: `${labels.length} ${labels.length === 1 ? 'scope' : 'scopes'}`,
  }));
}

/** Everything the key will have, by step, each with a way back to change it. */
export function KeyReview({
  form,
  orgId,
  orgName,
  onEdit,
}: {
  form: KeyForm;
  orgId: string | null;
  orgName: string;
  onEdit: (step: StepId) => void;
}) {
  const zone = useOrgTimeZone(orgId ?? undefined);
  const at = expiresAt(form.expiry, form.cap?.maxDays);
  const reach = orgId !== null ? orgName : form.onPlatform ? 'Platform' : 'All organizations';
  const expiry = at === null ? 'No expiry' : `Expires ${formatDateTimeIn(at, zone)}`;
  const sections: WizardReviewSection<StepId>[] = [
    {
      id: 'basics',
      title: 'Key',
      rows: [
        {
          icon: KeyRound,
          title: form.name.trim(),
          meta: [reach, orgId !== null && form.kind === 'personal' ? 'Personal' : null]
            .filter(Boolean)
            .join(' · '),
        },
      ],
    },
    {
      id: 'access',
      title: 'Access',
      rows: [
        ...accessRows(form),
        ...(form.scansWrite && orgId !== null
          ? [
              {
                icon: ScanLine,
                title: 'Terminals',
                meta: String(form.terminalIds.length),
              },
            ]
          : []),
        ...(form.onPlatform ? [{ icon: Ban, title: "Keys can't", line: PLATFORM_KEY_NEVER }] : []),
      ],
    },
    {
      id: 'limits',
      title: 'Limits',
      rows: [
        {
          icon: Network,
          title: form.ipAllow.length ? form.ipAllow.join(', ') : 'Any IP',
          mono: form.ipAllow.length > 0,
        },
        { icon: CalendarClock, title: expiry },
        ...(orgId !== null
          ? [
              {
                icon: Gauge,
                title: RATE_TIERS.find((o) => o.value === form.rate)?.label ?? form.rate,
                meta: 'Rate',
              },
            ]
          : []),
        { icon: TestTube2, title: form.keyMode === 'test' ? 'Test' : 'Live', meta: 'Mode' },
      ],
    },
  ];
  return (
    <WizardReview
      sections={sections}
      onEdit={onEdit}
      consequences={[
        { icon: KeyRound, text: 'The key is shown once.' },
        {
          icon: CalendarClock,
          text: at === null ? 'It does not expire.' : `It expires ${formatDateTimeIn(at, zone)}.`,
        },
      ]}
    />
  );
}
