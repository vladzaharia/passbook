import {
  Clock,
  KeyRound,
  type LucideIcon,
  MapPin,
  QrCode,
  Smartphone,
  Ticket,
  Users,
} from 'lucide-react';
import type { ScanSetupCheck } from '@/shared/contracts/scan-setup-intent.ts';
import { hasErrors } from '@/shared/scan-setup-checks.ts';
import { zoneLabel, zoneOptions } from '@/web/lib/timezones.ts';
import {
  ErrorState,
  FormField,
  type ReviewConsequence,
  Select,
  Skeleton,
  type WizardReviewSection,
} from '@/web/ui/index.ts';
import { CheckList } from './check-list.tsx';
import { type Draft, STEPS, type StepId, skipsWhen } from './draft.ts';
import { type LineKey, plural, type SummaryLine, settingsLine } from './summary.ts';
import type { SetupPreview } from './types.ts';

const ZONES = zoneOptions().map((z) => ({ value: z.value, label: z.label }));
const ICON: Record<LineKey, LucideIcon> = {
  where: MapPin,
  admits: Ticket,
  when: Clock,
  scanners: Users,
  devices: Smartphone,
};
const ORDER: readonly LineKey[] = ['where', 'admits', 'when', 'scanners', 'devices'];

/** One band per answered step, in rail order, each with Edit. */
export function reviewSections(
  d: Draft,
  lines: readonly SummaryLine[],
): WizardReviewSection<StepId>[] {
  return ORDER.flatMap((key) => {
    const line = lines.find((l) => l.key === key);
    if (!line || (key === 'when' && skipsWhen(d))) return [];
    const title = STEPS.find((s) => s.id === line.step)?.title ?? line.label;
    // The door's name is the answer to Where; the place, when there is one, is its line.
    const row =
      key === 'where'
        ? {
            title: d.name.trim(),
            ...(line.value ? { line: [line.value, ...line.detail].join(' · ') } : {}),
          }
        : {
            title: line.value ?? 'Not set',
            ...(line.detail.length > 0 ? { line: line.detail.join(' · ') } : {}),
          };
    return [
      {
        id: line.step,
        title,
        rows: [{ icon: ICON[key], ...row }],
      },
    ];
  });
}

/** What Set up does: always the pairing codes; PINs only when staff will sign in. */
export function reviewConsequences(d: Draft): ReviewConsequence[] {
  return [
    { icon: QrCode, text: 'Pairing codes follow.' },
    ...(d.scanners === 'staff' && d.staff.length > 0
      ? [{ icon: KeyRound, text: 'Each staff member gets a PIN, shown once.' }]
      : []),
  ];
}

/** Above the bands: the plan's checks with one-tap fixes, and the time zone once. */
export function ReviewChecks({
  preview,
  timeZone,
  onZone,
  onFix,
  namesFor,
}: {
  preview: {
    data: SetupPreview | undefined;
    error: unknown;
    isPending: boolean;
    refetch: () => unknown;
  };
  timeZone: string;
  onZone: (zone: string) => void;
  onFix: (c: ScanSetupCheck) => void;
  namesFor: (c: ScanSetupCheck) => { device?: string; person?: string };
}) {
  const checks = preview.data?.plan.checks ?? [];
  const settings = settingsLine(preview.data?.plan.sessions[0]);
  return (
    <div className="grid gap-3">
      <section
        aria-label="Checks"
        className="grid gap-3 rounded-lg border border-border bg-surface-raised p-3"
      >
        <h3 className="flex items-center gap-2 text-xs font-semibold tracking-wider text-fg-muted uppercase">
          Checks
          {checks.length > 0 ? (
            <span className="rounded-full bg-surface-sunken px-2 tabular-nums">
              {checks.length}
            </span>
          ) : null}
        </h3>
        {preview.error ? (
          <ErrorState
            inline
            error={preview.error}
            subject="the plan"
            onRetry={() => preview.refetch()}
          />
        ) : preview.isPending ? (
          <Skeleton className="h-10" />
        ) : (
          <CheckList checks={checks} namesFor={namesFor} onFix={onFix} />
        )}
        {settings ? (
          <p data-testid="settings-line" className="text-sm text-fg-muted">
            {settings}
          </p>
        ) : null}
        {hasErrors(checks) ? (
          <p role="status" className="text-xs text-danger">
            Fix {plural(checks.filter((c) => c.level === 'error').length, 'error')} to set up.
          </p>
        ) : null}
      </section>
      <section
        aria-label="Time zone"
        className="rounded-lg border border-border bg-surface-raised p-3"
      >
        <FormField label="Time zone" className="min-w-0 max-w-sm">
          {(c) => (
            <Select
              {...c}
              options={
                ZONES.some((z) => z.value === timeZone)
                  ? ZONES
                  : [{ value: timeZone, label: zoneLabel(timeZone) }, ...ZONES]
              }
              value={timeZone}
              onValueChange={onZone}
            />
          )}
        </FormField>
      </section>
    </div>
  );
}
