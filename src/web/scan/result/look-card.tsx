import { Ticket } from 'lucide-react';
import type { ReactNode } from 'react';
import type { IdentifyResult } from '../machine/identify-state.ts';
import { IdentifyHeader, IdentityNotes, IdentityRecent, PassRow } from './look-parts.tsx';
import type { LocalNote } from './use-quick-note.ts';
import './identity.css';
import './look.css';

/** The frame every Look up card shares: neutral sky, the hatch header, one scrolling body. */
export function LookFrame({
  at,
  title,
  children,
}: {
  at: number;
  title?: string;
  children: ReactNode;
}) {
  return (
    <section
      className="scan-result scan-look"
      data-kind="neutral"
      data-testid="scan-look-card"
      aria-labelledby="scan-look-heading"
    >
      <IdentifyHeader at={at} {...(title ? { title } : {})} />
      <div className="scan-result-body scan-look-body">{children}</div>
    </section>
  );
}

/**
 * The record Look up found: who, then each pass as facts, the recent scans and the notes. It reads
 * "Looked up", never a verdict. Several passes each get their own Check in; one pass's is in the
 * action row.
 */
export function IdentityCard({
  result,
  local,
  onCheckIn,
}: {
  result: IdentifyResult;
  local: readonly LocalNote[];
  /** Absent while the loop is busy: the per-pass buttons hide rather than do nothing. */
  onCheckIn?: ((passId: string) => void) | undefined;
}) {
  const record = result.record;
  if (!record) return null;
  const { holder, passes } = record;
  const several = passes.length > 1;
  return (
    <LookFrame at={result.at}>
      <div className="scan-identity">
        {holder.photoUrl ? (
          <img className="scan-identity-photo" src={holder.photoUrl} alt="" />
        ) : (
          <span className="scan-pass-tile" aria-hidden>
            <Ticket size={22} />
          </span>
        )}
        <div className="scan-identity-text">
          <p className="scan-result-holder" dir="auto">
            {holder.title}
          </p>
          {holder.subtitle ? <p className="scan-identity-meta">{holder.subtitle}</p> : null}
        </div>
      </div>
      <ul className="scan-look-passes">
        {passes.map((pass) => (
          <PassRow
            key={pass.passId}
            pass={pass}
            onCheckIn={several && onCheckIn ? () => onCheckIn(pass.passId) : undefined}
          />
        ))}
      </ul>
      <IdentityRecent recent={record.recent} />
      <IdentityNotes notes={record.notes} local={local} />
    </LookFrame>
  );
}
