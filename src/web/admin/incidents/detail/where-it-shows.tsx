import { Check, Globe, type LucideIcon, Minus, PanelTop, ScanLine } from 'lucide-react';
import { INCIDENT_DETAIL, INCIDENT_SURFACE } from '@/shared/copy/incidents.ts';
import { NOTICE_IMPACT } from '@/shared/copy/notices.ts';
import { type IncidentSurfaces, incidentSurfaces } from '@/shared/notices.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { Badge, Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { noticeStamp } from '@/web/ui/notice-timeline.tsx';
import { componentLabel } from '../labels.ts';
import { BannerPreview, NotShown, PublicEntryPreview, ScannerChipPreview } from '../previews.tsx';
import type { AdminIncident } from '../queries.ts';
import { scannerRuleReason } from '../scanner-rule.ts';

const R = INCIDENT_DETAIL.reason;

/** The one-line reason a surface is on or off. */
export function surfaceReasons(
  i: AdminIncident,
  s: IncidentSurfaces,
): Record<keyof Pick<IncidentSurfaces, 'publicPage' | 'consoleBanner' | 'scanners'>, string> {
  const open = i.resolvedAt === null;
  const withdrawn = i.withdrawnAt !== null;
  const orgs = i.audience === 'orgs';
  const component = componentLabel(i.component);
  const publicPage = s.publicPage
    ? open
      ? R.audienceAll
      : R.historyAll
    : withdrawn
      ? R.withdrawn
      : orgs
        ? R.audienceOrgs(i.orgs.length)
        : R.resolvedOld;
  const banner = s.consoleBanner
    ? `${orgs ? R.shownOrgs(i.orgs.length) : R.shownAll}. ${s.dismissible ? R.dismissible : R.pinned}`
    : withdrawn
      ? R.withdrawn
      : R.resolved;
  const scanners = s.scanners
    ? i.component === 'scanning'
      ? R.scanning(component)
      : R.scanningImpact(component, NOTICE_IMPACT[i.impact])
    : withdrawn
      ? R.withdrawn
      : !open
        ? R.resolved
        : scannerRuleReason(R.notScanning);
  return { publicPage, consoleBanner: banner, scanners };
}

function Row({
  icon: Glyph,
  label,
  on,
  tone = 'success',
  reason,
  children,
}: {
  icon: LucideIcon;
  label: string;
  on: boolean;
  /** The Yes badge: the public page is the one that tells customers, so it warns. */
  tone?: 'success' | 'warning';
  reason: string;
  children: React.ReactNode;
}) {
  return (
    <li
      data-surface={label}
      className="grid gap-3 py-4 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:items-center md:gap-6"
    >
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-surface-sunken text-fg">
          <Glyph aria-hidden className="size-4" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <b className="text-sm font-semibold text-fg-strong">{label}</b>
            <Badge tone={on ? tone : 'neutral'}>
              {on ? <Check aria-hidden /> : <Minus aria-hidden />}
              {on ? INCIDENT_DETAIL.yes : INCIDENT_DETAIL.no}
            </Badge>
          </div>
          <p className="text-xs text-fg-muted">{reason}</p>
        </div>
      </div>
      {children}
    </li>
  );
}

/** The three surfaces, each from `incidentSurfaces`, with what it would show. */
export function WhereItShows({ incident, now }: { incident: AdminIncident; now: number }) {
  const s = incidentSurfaces(incident, now);
  const reasons = surfaceReasons(incident, s);
  const latest = incident.updates[0];
  const updatedAt = latest?.postedAt ?? incident.updatedAt;
  const updated = noticeStamp(updatedAt, DEFAULT_TIME_ZONE, now);
  const shared = {
    title: incident.title,
    status: incident.status,
    impact: incident.impact,
    updated,
  };
  return (
    <Card>
      <CardHeader title={INCIDENT_DETAIL.surfacesTitle} />
      <CardBody>
        <ul className="divide-y divide-border">
          <Row
            icon={Globe}
            label={INCIDENT_SURFACE.publicPage}
            on={s.publicPage}
            tone="warning"
            reason={reasons.publicPage}
          >
            {s.publicPage ? (
              <PublicEntryPreview {...shared} text={latest?.body ?? incident.note} />
            ) : (
              <NotShown />
            )}
          </Row>
          <Row
            icon={PanelTop}
            label={INCIDENT_SURFACE.consoleBanner}
            on={s.consoleBanner}
            reason={reasons.consoleBanner}
          >
            {s.consoleBanner ? (
              <BannerPreview {...shared} dismissible={s.dismissible} />
            ) : (
              <NotShown />
            )}
          </Row>
          <Row
            icon={ScanLine}
            label={INCIDENT_SURFACE.scanners}
            on={s.scanners}
            reason={reasons.scanners}
          >
            {s.scanners ? (
              <ScannerChipPreview title={incident.title} impact={incident.impact} />
            ) : (
              <NotShown />
            )}
          </Row>
        </ul>
      </CardBody>
    </Card>
  );
}
