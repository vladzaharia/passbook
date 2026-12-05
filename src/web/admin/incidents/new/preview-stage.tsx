import { X } from 'lucide-react';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { IncidentImpactSchema, IncidentStatusSchema } from '@/shared/contracts/status.ts';
import { INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';
import { NOTICE_IMPACT, NOTICE_STATUS } from '@/shared/copy/notices.ts';
import type { IncidentSurfaces } from '@/shared/notices.ts';
import { formatZoneAbbr } from '@/web/lib/format.ts';
import { Badge, Banner, Button } from '@/web/ui/index.ts';
import { noticeStamp } from '@/web/ui/notice-timeline.tsx';
import { ImpactPill } from '../pills.tsx';

/** Plain props: swap these for `detail/previews.tsx` once it lands. */
export interface PreviewProps {
  title: string;
  status: Exclude<z.infer<typeof IncidentStatusSchema>, 'resolved'>;
  impact: z.infer<typeof IncidentImpactSchema>;
  /** Epoch ms. */
  updatedAt: number;
  text: string;
}

const ZONE = 'America/Los_Angeles';

function Frame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold tracking-wider text-fg-muted uppercase">{label}</h3>
      {children}
    </section>
  );
}

const NotShown = () => (
  <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-sm text-fg-muted">
    {W.preview.notShown}
  </p>
);

export function PreviewBanner(p: PreviewProps) {
  return (
    <Banner
      tone={`incident-${p.impact}`}
      action={
        <span className="inline-flex items-center gap-1">
          <Button size="sm" variant="ghost" tabIndex={-1}>
            {W.preview.view}
          </Button>
          <X aria-hidden className="size-4" />
        </span>
      }
    >
      {p.title}
      <span className="ml-2 text-xs opacity-80">
        {NOTICE_STATUS[p.status]} · {noticeStamp(p.updatedAt, ZONE)}{' '}
        {formatZoneAbbr(p.updatedAt, ZONE)}
      </span>
    </Banner>
  );
}

export function PreviewStatusEntry(p: PreviewProps) {
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-surface-raised p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-fg-strong">{p.title}</span>
        <ImpactPill impact={p.impact} />
      </div>
      <p className="text-xs text-fg-muted">
        {NOTICE_STATUS[p.status]} · {noticeStamp(p.updatedAt, ZONE)}{' '}
        {formatZoneAbbr(p.updatedAt, ZONE)}
      </p>
      <p className="line-clamp-3 text-sm text-fg">{p.text}</p>
    </div>
  );
}

export function PreviewScannerChip(p: PreviewProps) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm">
      <span className="font-medium text-fg-strong">{W.preview.scanner_name}</span>
      <Badge tone="warning">{NOTICE_IMPACT[p.impact]}</Badge>
      <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-fg-muted">
        <span aria-hidden className="size-2 rounded-full bg-success" />
        {W.preview.online}
      </span>
    </div>
  );
}

/** The three places the incident shows, live from the form. Decoration: inert for assistive tech. */
export function PreviewStage({ surfaces, ...p }: { surfaces: IncidentSurfaces } & PreviewProps) {
  return (
    <div aria-hidden="true" inert className="flex flex-col gap-5">
      <Frame label={W.preview.banner}>
        {surfaces.consoleBanner ? <PreviewBanner {...p} /> : <NotShown />}
      </Frame>
      <Frame label={W.preview.page}>
        {surfaces.publicPage ? <PreviewStatusEntry {...p} /> : <NotShown />}
      </Frame>
      <Frame label={W.preview.scanner}>
        {surfaces.scanners ? <PreviewScannerChip {...p} /> : <NotShown />}
      </Frame>
    </div>
  );
}
