import { useState } from 'react';
import { INCIDENT_DETAIL, INCIDENT_PAGE } from '@/shared/copy/incidents.ts';
import { NOTICE_STATUS } from '@/shared/copy/notices.ts';
import { DEFAULT_TIME_ZONE } from '@/shared/time-zone.ts';
import { Button, Card, CardBody, CardHeader } from '@/web/ui/index.ts';
import { NoticeTimeline } from '@/web/ui/notice-timeline.tsx';
import type { AdminIncident } from '../queries.ts';
import { UpdateDialog } from './dialogs.tsx';
import { type Closures, canEditUpdate, type OnRefused } from './rules.ts';

const RECENT = 5;

/** Newest first: status, impact, text, time and author. Edit shows while an update is under 24 h old. */
export function UpdatesCard({
  incident,
  now,
  closed,
  onRefused,
}: {
  incident: AdminIncident;
  now: number;
  closed: Closures;
  onRefused: OnRefused;
}) {
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [all, setAll] = useState(false);
  const total = incident.updates.length;
  const shown = all || total <= RECENT ? incident.updates : incident.updates.slice(0, RECENT);
  return (
    <Card>
      <CardHeader
        title={INCIDENT_DETAIL.updatesTitle}
        actions={<span className="text-xs font-normal text-fg-muted">{INCIDENT_PAGE.zone}</span>}
      />
      <CardBody>
        <NoticeTimeline
          updates={shown}
          timeZone={DEFAULT_TIME_ZONE}
          now={now}
          action={(u) =>
            canEditUpdate(incident, u, now, closed) ? (
              <Button
                variant="link"
                onClick={() => setEditing({ id: u.id, body: u.body })}
                aria-label={INCIDENT_DETAIL.post.editUpdate(NOTICE_STATUS[u.status])}
              >
                {INCIDENT_DETAIL.edit}
              </Button>
            ) : null
          }
        />
        {total > RECENT ? (
          <Button
            variant="outline"
            size="sm"
            className="mt-3"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? INCIDENT_DETAIL.showFewer : INCIDENT_DETAIL.showAll(total)}
          </Button>
        ) : null}
      </CardBody>
      <UpdateDialog
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
        onRefused={onRefused}
        incidentId={incident.id}
        update={editing}
      />
    </Card>
  );
}
