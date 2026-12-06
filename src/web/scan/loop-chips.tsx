import type { ReactNode } from 'react';
import type { ScanSession } from '../../shared/contracts/scan-session.ts';
import { nextChecking } from './machine/derive.ts';
import type { ScanState } from './machine/types.ts';
import { NextChip, SyncChip, syncChipOf } from './ui/chips.tsx';
import { StepUpPill } from './ui/step-up-pill.tsx';

export function LoopChips({
  s,
  now,
  staff,
  children,
  after,
}: {
  s: ScanState;
  now: number;
  staff: ScanSession['staff'];
  children: ReactNode;
  after: ReactNode;
}) {
  const sync = syncChipOf(s, now);
  return (
    <>
      {nextChecking(s) ? <NextChip /> : null}
      {sync ? <SyncChip state={sync} /> : null}
      {children}
      <StepUpPill staff={staff} />
      {after}
    </>
  );
}
