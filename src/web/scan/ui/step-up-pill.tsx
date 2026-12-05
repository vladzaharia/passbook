import { ShieldCheck } from 'lucide-react';
import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import { ASSURANCE_LEVEL_LABEL } from '../../../shared/copy/scan-badges.ts';
import './step-up-pill.css';

/** A held step-up: "High" in the capsule while it lasts. The session carries no expiry yet. */
export function StepUpPill({ staff }: { staff: ScanSession['staff'] }) {
  const level = staff?.assurance?.stepLevel;
  if (!level) return null;
  return (
    <span className="scan-chip scan-step-pill" data-testid="scan-step-up-pill">
      <ShieldCheck aria-hidden size={14} />
      {ASSURANCE_LEVEL_LABEL[level]}
    </span>
  );
}
