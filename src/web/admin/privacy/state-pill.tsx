import {
  CheckCircle2,
  CircleDashed,
  CirclePause,
  Loader2,
  type LucideIcon,
  Undo2,
  XCircle,
} from 'lucide-react';
import type { DataRequestState } from '@/shared/contracts/data-requests.ts';
import { DATA_REQUEST_STATE_TEXT } from '@/shared/copy/privacy.ts';
import type { Tone } from '@/web/lib/status.ts';
import { StatusPill } from '@/web/ui/index.ts';

const STATE: Record<DataRequestState, { tone: Tone; icon: LucideIcon }> = {
  open: { tone: 'info', icon: CircleDashed },
  erasing: { tone: 'warning', icon: Loader2 },
  on_hold: { tone: 'warning', icon: CirclePause },
  done: { tone: 'success', icon: CheckCircle2 },
  declined: { tone: 'neutral', icon: XCircle },
  withdrawn: { tone: 'neutral', icon: Undo2 },
};

/** The request's state, icon and text. */
export function RequestStatePill({ state }: { state: DataRequestState }) {
  const s = STATE[state];
  return (
    <StatusPill status={`request_${state}`} tone={s.tone} icon={s.icon}>
      {DATA_REQUEST_STATE_TEXT[state]}
    </StatusPill>
  );
}
