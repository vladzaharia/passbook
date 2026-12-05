import { ChevronRight, Wallet } from 'lucide-react';
import { DockButton } from '../ui/dock.tsx';
import { ACCEPTED_COPY } from './copy.ts';

const label = (n: number) => ACCEPTED_COPY.count.replace('{n}', String(n));

/** The handheld thumb row's square wallet button, between Look up and Torch. */
export function AcceptedButton({ onOpen }: { onOpen: () => void }) {
  return (
    <DockButton
      shape="square"
      aria-label={ACCEPTED_COPY.title}
      data-testid="accepted-open"
      onClick={onOpen}
    >
      <Wallet aria-hidden size={22} />
    </DockButton>
  );
}

/** The tablet dock's stack: three strips, the top one titled, at the dock's right end. */
export function AcceptedStack({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      className="scan-acc-stack"
      data-testid="accepted-open"
      aria-label={label(count)}
      onClick={onOpen}
    >
      <span aria-hidden className="scan-acc-strip" data-i="2" />
      <span aria-hidden className="scan-acc-strip" data-i="1" />
      <span className="scan-acc-strip" data-i="0">
        <Wallet aria-hidden size={18} />
        <span className="scan-acc-title">{label(count)}</span>
      </span>
    </button>
  );
}

/** The Start card's row: the list of names, and the way into the sheet. */
export function AcceptedRow({ names, onOpen }: { names: string; onOpen: () => void }) {
  return (
    <button type="button" className="scan-acc-row" data-testid="accepted-row" onClick={onOpen}>
      <Wallet aria-hidden size={18} />
      <span className="scan-acc-row-text">
        <span className="scan-start-label-text">{ACCEPTED_COPY.title}</span>
        <span className="scan-card-line" dir="auto">
          {names}
        </span>
      </span>
      <ChevronRight aria-hidden size={18} />
    </button>
  );
}
