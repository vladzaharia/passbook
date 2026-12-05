import type { ReactNode } from 'react';
import type { z } from 'zod';
import type { IncidentImpactSchema, IncidentStatusSchema } from '@/shared/contracts/status.ts';
import { INCIDENT_WIZARD as W } from '@/shared/copy/incidents.ts';
import type { IncidentSurfaces } from '@/shared/notices.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { noticeStamp } from '@/web/ui/notice-timeline.tsx';
import { BannerPreview, NotShown, PublicEntryPreview, ScannerChipPreview } from '../previews.tsx';

type Status = z.infer<typeof IncidentStatusSchema>;
type Impact = z.infer<typeof IncidentImpactSchema>;

function Frame({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold tracking-wider text-fg-muted uppercase">{label}</h3>
      {children}
    </section>
  );
}

/** The three places the incident shows, live from the form. Decoration: inert for assistive tech. */
export function PreviewStage({
  surfaces,
  updatedAt,
  dismissible,
  ...p
}: {
  surfaces: IncidentSurfaces;
  /** False for an open outage: the banner has no close button. */
  dismissible: boolean;
  title: string;
  status: Status;
  impact: Impact;
  /** Epoch ms. */
  updatedAt: number;
  text: string;
}) {
  const shared = {
    title: p.title,
    status: p.status,
    impact: p.impact,
    updated: noticeStamp(updatedAt, DEFAULT_TIME_ZONE),
  };
  return (
    <div aria-hidden="true" inert className="flex flex-col gap-5">
      <Frame label={W.preview.banner}>
        {surfaces.consoleBanner ? (
          <BannerPreview {...shared} dismissible={dismissible} />
        ) : (
          <NotShown />
        )}
      </Frame>
      <Frame label={W.preview.page}>
        {surfaces.publicPage ? <PublicEntryPreview {...shared} text={p.text} /> : <NotShown />}
      </Frame>
      <Frame label={W.preview.scanner}>
        {surfaces.scanners ? (
          <ScannerChipPreview title={p.title} impact={p.impact} />
        ) : (
          <NotShown />
        )}
      </Frame>
    </div>
  );
}
