import { useEffect, useState } from 'react';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { sessionTime } from '../../ui/session-time.ts';
import { CallManagerControl } from '../call-manager/call-manager.tsx';
import type { CallManager } from '../call-manager/use-call-manager.ts';
import { keyLabel, type Zone } from '../keys.ts';
import { Kbd } from './command-field.tsx';
import { zoneOf } from './focus.ts';
import { type HintFacts, hintsOf } from './hints.ts';
import { useCurrentInputMode } from './input-mode.ts';

const S = OPERATOR_COPY.status;

/** Where focus is, as the hints care: the field, a note, or anywhere else. */
function useFocusZone(): Zone {
  const [zone, setZone] = useState<Zone>(() => zoneOf(document.activeElement));
  useEffect(() => {
    const read = () => setZone(zoneOf(document.activeElement));
    const out = () => queueMicrotask(read);
    document.addEventListener('focusin', read);
    document.addEventListener('focusout', out);
    return () => {
      document.removeEventListener('focusin', read);
      document.removeEventListener('focusout', out);
    };
  }, []);
  return zone;
}

/** The open record's primary button, as it reads (its keycap left out). */
function primaryLabelOf(): string | undefined {
  const button = document.querySelector('[data-operator-record] [data-primary]');
  if (!button) return undefined;
  const copy = button.cloneNode(true) as Element;
  for (const cap of copy.querySelectorAll('.op-keycap, kbd')) cap.remove();
  return copy.textContent?.trim() || undefined;
}

/** Connection and last sync on the left, the keys that work right now on the right. Fine pointer only. */
export function StatusBar({
  online,
  syncedAt,
  place,
  facts,
  timeZone,
  onHelp,
  call,
}: {
  online: boolean;
  syncedAt: number | null;
  place: string;
  facts: Omit<HintFacts, 'zone' | 'primaryLabel'>;
  timeZone: string | undefined;
  onHelp: () => void;
  call: CallManager;
}) {
  const zone = useFocusZone();
  const [primaryLabel, setPrimaryLabel] = useState<string | undefined>();
  // The record's buttons render after this bar does: read them once the commit is done.
  useEffect(() => setPrimaryLabel(primaryLabelOf()));
  // Touch has no key hints; the bar stays only for Call manager, which a desk without inputs still needs.
  const touch = useCurrentInputMode() === 'touch';
  if (touch && !call.visible) return null;
  const hints = hintsOf({ ...facts, zone, primaryLabel });
  return (
    // biome-ignore lint/a11y/useSemanticElements: a footer is only a landmark directly under body
    <div role="contentinfo" className="op-status" aria-label={OPERATOR_COPY.landmark.status}>
      <span className="op-status-left">
        <span className="op-dot" data-off={online ? undefined : ''} aria-hidden />
        {online ? S.online : S.offline}
        {syncedAt ? (
          <span className="op-status-synced">
            {' · '}
            {S.synced.replace('{time}', sessionTime(syncedAt, timeZone))}
          </span>
        ) : null}
        {place ? <span className="op-status-place"> · {place}</span> : null}
      </span>
      <CallManagerControl m={call} />
      {touch ? null : (
        <span className="op-status-keys">
          <span className="op-status-hints" aria-hidden>
            {hints.map((h) => (
              <span key={h.label}>
                <Kbd>{keyLabel(h.keys)}</Kbd> {h.label}
              </span>
            ))}
          </span>
          <button type="button" className="op-status-help" onClick={onHelp}>
            <Kbd>?</Kbd> {OPERATOR_COPY.hints.shortcuts}
          </button>
        </span>
      )}
    </div>
  );
}
