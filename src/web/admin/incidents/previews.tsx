import { Minus, X } from 'lucide-react';
import type { z } from 'zod';
import type { IncidentImpactSchema, IncidentStatusSchema } from '@/shared/contracts/status.ts';
import { INCIDENT_DETAIL } from '@/shared/copy/incidents.ts';
import { NOTICE_COPY, NOTICE_STATUS } from '@/shared/copy/notices.ts';
import { cn } from '@/web/lib/cn.ts';
import { Banner, Button, IconButton } from '@/web/ui/index.ts';
import { IMPACT_ICON } from '@/web/ui/notice-timeline.tsx';
import { IMPACT_TONE } from './labels.ts';
import { ImpactPill, StatusPill } from './pills.tsx';

type Status = z.infer<typeof IncidentStatusSchema>;
type Impact = z.infer<typeof IncidentImpactSchema>;

/** What every preview needs. Times arrive formatted: the host chooses the zone. */
export interface PreviewProps {
  title: string;
  status: Status;
  impact: Impact;
  /** `2:31 PM`: the time of the latest update, already formatted. */
  updated: string;
  /** The latest update's text. */
  text: string;
}

const ICON_TONE = { info: 'text-info', warning: 'text-warning', danger: 'text-danger' } as const;

/** A dashed box where a surface shows nothing. */
export function NotShown() {
  return (
    <div className="flex min-h-14 items-center justify-center gap-2 rounded-md border border-dashed border-border-strong text-sm text-fg-muted">
      <Minus aria-hidden className="size-4" />
      {INCIDENT_DETAIL.notShown}
    </div>
  );
}

/** The incident as the public status page lists it. */
export function PublicEntryPreview({ title, status, impact, updated, text }: PreviewProps) {
  const Glyph = IMPACT_ICON[impact];
  return (
    <div
      aria-hidden
      className="pointer-events-none flex flex-col gap-2 rounded-md border border-border bg-surface-raised p-3 select-none"
    >
      <div className="flex items-start gap-2">
        <Glyph className={cn('mt-0.5 size-4 shrink-0', ICON_TONE[IMPACT_TONE[impact]])} />
        <b className="min-w-0 flex-1 text-sm font-semibold break-words text-fg-strong">{title}</b>
        <span className="text-xs whitespace-nowrap text-fg-muted">{updated}</span>
      </div>
      <p className="text-sm text-fg">{text}</p>
      <div className="flex gap-1.5">
        <StatusPill status={status} />
        <ImpactPill impact={impact} />
      </div>
    </div>
  );
}

/** The console banner as it looks, not clickable. `dismissible` adds the close button. */
export function BannerPreview({
  title,
  status,
  impact,
  updated,
  dismissible = true,
}: Omit<PreviewProps, 'text'> & { dismissible?: boolean }) {
  const resolved = status === 'resolved';
  return (
    <div aria-hidden className="pointer-events-none select-none">
      <Banner
        tone={resolved ? 'incident-resolved' : `incident-${impact}`}
        role="presentation"
        // One row at the preview's width whatever the viewport: the real bar wraps and centres.
        className="flex-nowrap items-start justify-start gap-3 rounded-lg border px-3 py-2 [&>span:nth-of-type(1)]:min-w-0 [&>span:nth-of-type(1)]:flex-1"
        action={
          <span className="flex shrink-0 items-center gap-1.5">
            <Button variant="outline" size="sm" tabIndex={-1}>
              {NOTICE_COPY.view}
            </Button>
            {dismissible ? (
              <IconButton
                label={NOTICE_COPY.dismiss}
                size="sm"
                icon={<X aria-hidden />}
                tabIndex={-1}
              />
            ) : null}
          </span>
        }
      >
        <b className="line-clamp-2 block text-sm font-semibold break-words">{title}</b>
        <span className="block font-normal break-words">
          {NOTICE_STATUS[status]} · {INCIDENT_DETAIL.preview.updatedWord} {updated}
        </span>
      </Banner>
    </div>
  );
}

/** The chip a door scanner shows beside its name. */
export function ScannerChipPreview({ title, impact }: Pick<PreviewProps, 'title' | 'impact'>) {
  const Glyph = IMPACT_ICON[impact];
  return (
    <div
      aria-hidden
      className="pointer-events-none flex min-w-0 items-center gap-2 overflow-hidden rounded-md border border-border bg-surface-sunken px-3 py-2.5 select-none"
    >
      <b className="shrink-0 text-sm font-semibold text-fg-strong">
        {INCIDENT_DETAIL.preview.scanner}
      </b>
      <span
        className={cn(
          'inline-flex min-w-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs',
          impact === 'outage'
            ? 'border-danger-border bg-danger-subtle text-danger'
            : 'border-warning-border bg-warning-subtle text-warning',
        )}
      >
        <Glyph className="size-3 shrink-0" />
        <span className="truncate">{title}</span>
      </span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-fg-muted">
        <i className="size-1.5 rounded-full bg-success" />
        {INCIDENT_DETAIL.preview.online}
      </span>
    </div>
  );
}
