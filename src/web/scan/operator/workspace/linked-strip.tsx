import type { ScanSession } from '../../../../shared/contracts/scan-session.ts';
import { reasonHeadline } from '../../../../shared/copy/scan-headline.ts';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { sessionTime } from '../../ui/session-time.ts';
import {
  type ActivityItem,
  nameOf,
  type Tone,
  toneOf,
  verdictOf,
} from '../lists/activity-model.ts';
import './linked-strip.css';

const C = OPERATOR_COPY.input;
const A = OPERATOR_COPY.activity;

type Linked = NonNullable<ScanSession['linked']>[number];
type LastScan = NonNullable<Linked['lastScan']>;

const TONE: Record<LastScan['verdict'], Tone> = {
  ok: 'ok',
  out: 'out',
  heads_up: 'hu',
  refused: 'no',
  undone: 'undone',
};

function wordOf(scan: LastScan): string {
  if (scan.verdict === 'ok') return A.checkedIn;
  if (scan.verdict === 'out') return A.checkedOut;
  if (scan.verdict === 'undone') return A.undone;
  if (scan.reason) return reasonHeadline(scan.reason);
  return scan.verdict === 'heads_up' ? 'Check required' : 'Not accepted';
}

/** Each linked Scanner's last scan, from the session; a newer feed row wins. Nothing renders without a link. */
export function LinkedStrip({
  linked,
  items,
  timeZone,
}: {
  linked: readonly Linked[];
  items: readonly ActivityItem[];
  timeZone?: string | undefined;
}) {
  if (!linked.length) return null;
  return (
    <section className="op-linked" aria-label={C.linked} data-testid="op-linked">
      {linked.map((device) => {
        const row = items.find((item) => item.deviceId === device.id);
        const fresh = row && (!device.lastScan || row.at >= device.lastScan.at) ? row : null;
        const tone = fresh ? toneOf(fresh) : device.lastScan ? TONE[device.lastScan.verdict] : null;
        const at = fresh?.at ?? device.lastScan?.at;
        return (
          <p key={device.id} className="op-linked-row" data-tone={tone ?? undefined}>
            <i
              className="op-linked-dot"
              data-online={device.online}
              role="img"
              aria-label={
                device.online ? OPERATOR_COPY.status.online : OPERATOR_COPY.status.offline
              }
            />
            <b className="op-linked-name">{device.name}</b>
            {at !== undefined ? (
              <span className="op-linked-last">
                {fresh ? `${nameOf(fresh)} · ` : ''}
                <em>{fresh ? verdictOf(fresh) : wordOf(device.lastScan as LastScan)}</em> ·{' '}
                {sessionTime(at, timeZone)}
              </span>
            ) : (
              <span className="op-linked-last">{C.linkedNone}</span>
            )}
          </p>
        );
      })}
    </section>
  );
}
