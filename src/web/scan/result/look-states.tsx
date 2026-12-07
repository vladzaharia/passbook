import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { SCAN_IDENTIFY_COPY } from '../../../shared/copy/scan-identify.ts';
import { scanLine } from '../../../shared/copy/scan-line.ts';
import type { ScanInput } from '../input/types.ts';
import type { IdentifyResult, OfflineLook } from '../machine/identify-state.ts';
import { sessionTime } from '../ui/session-time.ts';
import { LookFrame } from './look-card.tsx';
import { LOOK_COPY } from './look-copy.ts';
import { FactRow } from './look-parts.tsx';

/** No match, or a read that cannot be looked up: neutral, with the code in mono. Never red. */
export function NotFoundCard({ result, input }: { result: IdentifyResult; input: ScanInput }) {
  const refused = result.outcome === 'refused' && result.reason;
  const line = refused ? SCAN_REASON_COPY[result.reason as keyof typeof SCAN_REASON_COPY] : null;
  const copy = SCAN_IDENTIFY_COPY.notFound;
  return (
    <LookFrame at={result.at}>
      <p className="scan-look-big">{line?.headline ?? copy.headline}</p>
      <p className="scan-look-sub">{line ? scanLine(line.sub, {}) : copy.sub}</p>
      {input.code ? <code className="scan-look-code">{input.code}</code> : null}
    </LookFrame>
  );
}

/** Offline: the roster's status facts only. Names and notes need a connection. */
export function OfflineCard({ look, at }: { look: OfflineLook; at: number }) {
  const copy = SCAN_IDENTIFY_COPY.offline;
  return (
    <LookFrame at={at}>
      {look.listAt ? (
        <FactRow label={scanLine(copy.roster, { time: sessionTime(look.listAt) })} />
      ) : null}
      {look.listed ? (
        <>
          <FactRow label={copy.listedValid} />
          {look.state === 'in' ? <FactRow label={copy.usedToday} /> : null}
        </>
      ) : (
        <p className="scan-look-big">{SCAN_IDENTIFY_COPY.notFound.headline}</p>
      )}
      <p className="scan-look-sub">{copy.namesNeedConnection}</p>
      <FactRow label={LOOK_COPY.recent} value={copy.needsConnection} />
    </LookFrame>
  );
}

/** The request did not finish. Nothing was looked up, so nothing is shown as a record. */
export function FailedCard({ at }: { at: number }) {
  return (
    <LookFrame at={at}>
      <p className="scan-look-big">{LOOK_COPY.failed.headline}</p>
      <p className="scan-look-sub">{LOOK_COPY.failed.sub}</p>
    </LookFrame>
  );
}
