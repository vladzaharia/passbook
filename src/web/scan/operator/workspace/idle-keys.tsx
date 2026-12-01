import { Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { OPERATOR_COPY } from '../../../../shared/copy/scan-operator.ts';
import { detectPlatform, keyLabel } from '../keys.ts';
import { Kbd } from './command-field.tsx';

const L = OPERATOR_COPY.learn;
const H = OPERATOR_COPY.hints;

/** The five commands the operator learns first, in the order the card shows them. */
const FIVE = [
  { id: 'search', keys: '/', label: H.search, spoken: 'slash' },
  { id: 'open', keys: '↵', label: H.open, spoken: 'Enter' },
  { id: 'checkIn', keys: '⌘↵', label: H.checkIn, spoken: 'Command Enter' },
  { id: 'close', keys: 'Esc', label: H.close, spoken: 'Escape' },
  { id: 'undo', keys: '⌘Z', label: H.undo, spoken: 'Command Z' },
] as const;
type FiveId = (typeof FIVE)[number]['id'];

const storeKey = (staffId: string | undefined) => `op.learned.${staffId ?? 'device'}`;

function load(staffId: string | undefined): Set<FiveId> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(storeKey(staffId)) ?? '[]');
    const ids = new Set<string>(FIVE.map((c) => c.id));
    return new Set(
      Array.isArray(raw)
        ? raw.filter((id): id is FiveId => typeof id === 'string' && ids.has(id))
        : [],
    );
  } catch {
    return new Set();
  }
}

function commandOf(e: KeyboardEvent): FiveId | null {
  const mod = e.metaKey || e.ctrlKey;
  const key = e.key.toLowerCase();
  if (mod && key === 'enter') return 'checkIn';
  if (mod && key === 'z') return 'undo';
  if (mod && key === 'k') return 'search';
  if (mod || e.altKey) return null;
  if (key === 'enter') return 'open';
  if (key === 'escape') return 'close';
  if (
    key === '/' &&
    !(e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement)
  )
    return 'search';
  return null;
}

/** Which of the five keys this staff member has pressed. Kept per person on this device. */
export function useLearnedKeys(staffId: string | undefined, on = true): ReadonlySet<FiveId> {
  const [learned, setLearned] = useState(() => load(staffId));
  useEffect(() => setLearned(load(staffId)), [staffId]);
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const id = commandOf(e);
      if (!id) return;
      setLearned((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev).add(id);
        try {
          localStorage.setItem(storeKey(staffId), JSON.stringify([...next]));
        } catch {
          // Private mode: the card just forgets on reload.
        }
        return next;
      });
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [on, staffId]);
  return learned;
}

/** Five keys to start with; a line once all are learned. Not a control: only All shortcuts is. */
export function FiveKeys({
  learned,
  onHelp,
}: {
  learned: ReadonlySet<FiveId>;
  onHelp: () => void;
}) {
  const done = FIVE.every((c) => learned.has(c.id));
  const all = (
    <button type="button" className="op-learn-all" onClick={onHelp} aria-keyshortcuts="?">
      {done ? <Kbd>?</Kbd> : null}
      {L.all}
    </button>
  );
  if (done)
    return (
      <div className="op-learn" data-done data-testid="op-five-keys">
        {all}
      </div>
    );
  const mac = detectPlatform() === 'mac';
  return (
    <section className="op-learn" aria-label={L.title} data-testid="op-five-keys">
      <h3 className="op-learn-t">{L.title}</h3>
      <ul className="op-learn-cells">
        {FIVE.map((c) => (
          <li
            key={c.id}
            className="op-learn-cell"
            data-learned={learned.has(c.id) || undefined}
            aria-label={OPERATOR_COPY.keysFor
              .replace('{label}', c.label)
              .replace('{keys}', mac ? c.spoken : c.spoken.replace('Command', 'Control'))}
          >
            <span aria-hidden>
              <Kbd>{learned.has(c.id) ? <Check aria-hidden /> : keyLabel(c.keys)}</Kbd> {c.label}
            </span>
          </li>
        ))}
      </ul>
      {all}
    </section>
  );
}
