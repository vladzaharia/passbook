import { Check, CircleAlert, CircleMinus, CircleX } from 'lucide-react';
import type { PublicStatus } from '../../../shared/contracts/status.ts';
import { STATUS_COPY } from '../../../shared/copy/developers-ops.ts';
import { FaceArt } from '../../ui/art/face-art.tsx';
import '../../ui/art/scenes/face.css';
import { DEFAULT_TIME_ZONE } from '../../../shared/time-zone.ts';
import { formatDateTimeIn, formatShortDateIn, formatZoneAbbr } from '../../lib/format.ts';

/** Placeholder in the prerendered page: the Worker swaps it for the live body (modules/status/public-page.tsx). */
export const STATUS_SLOT = '<div data-status-slot="1"></div>';

const ICON = { operational: Check, degraded: CircleAlert, outage: CircleX, off: CircleMinus };
const PILL = {
  operational: 'success',
  degraded: 'warning',
  outage: 'danger',
  off: 'neutral',
} as const;

/** The page header's face: smiling when all is well, flat when degraded, sad when down. */
const FACE = { operational: 'happy', degraded: 'flat', outage: 'sad', off: 'flat' } as const;

/** The page is public, so there is no org: the platform's default zone, named. */
const clock = (ms: number) =>
  `${formatDateTimeIn(ms, DEFAULT_TIME_ZONE)} ${formatZoneAbbr(ms, DEFAULT_TIME_ZONE)}`;

type Incident = PublicStatus['incidents'][number];

function IncidentHead({ i, labels }: { i: Incident; labels: Map<string, string> }) {
  const tone = i.resolvedAt === null ? PILL[i.impact === 'notice' ? 'off' : i.impact] : 'neutral';
  const component = i.component === null ? null : (labels.get(i.component) ?? STATUS_COPY.scanning);
  return (
    <span className="row g2 wrap-row">
      <span className={`pill ${tone}`}>{STATUS_COPY.status[i.status]}</span>
      <span className="strong">{i.title}</span>
      {component && <span className="xs muted">{component}</span>}
      <time className="push xs muted nowrap" dateTime={new Date(i.startedAt).toISOString()}>
        {formatShortDateIn(i.startedAt)}
      </time>
    </span>
  );
}

/** Newest first, as the API sends them. */
function Updates({ i }: { i: Incident }) {
  return (
    <ol className="inc-updates">
      {i.updates.map((u) => (
        <li key={u.id}>
          <span className="row g2 wrap-row">
            <span className="strong sm">{STATUS_COPY.status[u.status]}</span>
            <time className="xs muted" dateTime={new Date(u.postedAt).toISOString()}>
              {clock(u.postedAt)}
            </time>
            {u.editedAt !== null && <span className="xs muted">{STATUS_COPY.edited}</span>}
          </span>
          <span className="sm">{u.body}</span>
        </li>
      ))}
    </ol>
  );
}

/** The status page body. Same markup at build (no data) and at request time (live), so no script is needed. */
export function StatusBody({ status }: { status: PublicStatus | null }) {
  if (!status) return <p className="muted mt8">{STATUS_COPY.unavailable}</p>;
  const labels = new Map<string, string>(status.components.map((c) => [c.id, c.label]));
  return (
    <>
      <div className={`status-banner ${PILL[status.overall]}`} role="status">
        <FaceArt
          className="status-face"
          size="sm"
          scene={status.overall === 'operational' ? 'cheer' : 'wink'}
          playOnLoad
          mood={FACE[status.overall]}
        />
        <strong>{STATUS_COPY.overall[status.overall]}</strong>
        <time className="push xs" dateTime={new Date(status.checkedAt).toISOString()}>
          {STATUS_COPY.checked} {clock(status.checkedAt)}
        </time>
      </div>
      <ul className="list card mt6 status-list">
        {status.components.map((c) => {
          const Icon = ICON[c.state];
          return (
            <li key={c.id} className="lrow">
              <span className="strong">{c.label}</span>
              <span className={`pill ${PILL[c.state]} push`}>
                <Icon aria-hidden="true" />
                {STATUS_COPY.state[c.state]}
              </span>
            </li>
          );
        })}
      </ul>
      <h2 className="h2 mt8">{STATUS_COPY.incidents}</h2>
      {status.incidents.length === 0 ? (
        <p className="muted mt4">{STATUS_COPY.noIncidents}</p>
      ) : (
        <ul className="list card mt4 status-list">
          {status.incidents.map((i) => (
            <li key={i.id} className="incident">
              {i.resolvedAt === null ? (
                <>
                  <IncidentHead i={i} labels={labels} />
                  <Updates i={i} />
                </>
              ) : (
                <details>
                  <summary>
                    <IncidentHead i={i} labels={labels} />
                    <span className="xs muted">
                      {STATUS_COPY.resolvedAt} {clock(i.resolvedAt)} · {STATUS_COPY.showUpdates}
                    </span>
                  </summary>
                  <Updates i={i} />
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** What the prerendered page holds: the heading and the slot. */
export function StatusView() {
  return (
    <>
      <h1 className="h1 page-h">{STATUS_COPY.title}</h1>
      <div data-status-slot="1" />
    </>
  );
}
