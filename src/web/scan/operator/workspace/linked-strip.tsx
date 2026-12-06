import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { sessionTime } from '../../ui/session-time.ts';
import { type ActivityItem, nameOf, toneOf, verdictOf } from '../lists/activity-model.ts';
import './linked-strip.css';

const C = OPERATOR_COPY.input;

/** Each linked Scanner's last scan, from the session feed. Nothing renders without a link. */
export function LinkedStrip({
  linked,
  items,
  timeZone,
}: {
  linked: readonly { id: string; name: string }[];
  items: readonly ActivityItem[];
  timeZone?: string | undefined;
}) {
  if (!linked.length) return null;
  return (
    <section className="op-linked" aria-label={C.linked} data-testid="op-linked">
      {linked.map((device) => {
        const last = items.find((item) => item.deviceId === device.id);
        return (
          <p key={device.id} className="op-linked-row" data-tone={last ? toneOf(last) : undefined}>
            <b className="op-linked-name">{device.name}</b>
            {last ? (
              <span className="op-linked-last">
                {nameOf(last)} · <em>{verdictOf(last)}</em> · {sessionTime(last.at, timeZone)}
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
