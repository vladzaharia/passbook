import { useEffect, useRef, useState } from 'react';
import type { ProfilePreflight } from '../../../../shared/contracts/scan-profile-checks.ts';
import type { ScanOutcome } from '../../machine/types.ts';
import { scanId } from '../../platform/id.ts';
import type { RecordContext } from './record.tsx';
import type { Act, Source } from './record-model.ts';

type Result = { step: 'continue'; continuation: string } | { step: 'cancel' };
export function useProfileDesk(
  ctx: RecordContext,
  outcome: ScanOutcome,
  source: Source,
  runBase: (act: Act) => void,
) {
  const [flow, setFlow] = useState<ProfilePreflight | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  const controller = useRef(new AbortController());
  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    return () => active.abort();
  }, []);
  const run = (act: Act) => {
    if (pending.current || flow) return;
    if (
      act.run.t !== 'check-in' ||
      source !== 'open' ||
      !outcome.card ||
      ctx.session.scanner?.mode !== 'test' ||
      !ctx.runtime.store.getSnapshot().state.online
    ) {
      runBase(act);
      return;
    }
    const input: ProfilePreflight = {
      input: { method: 'manual', passId: outcome.card.passId },
      actionId: act.run.actionId,
      idempotencyKey: scanId(),
    };
    pending.current = true;
    setBusy(true);
    setMessage('');
    void ctx.api
      .profilePreflight(input, controller.current.signal)
      .then((step) => {
        if (controller.current.signal.aborted) return;
        if (step.step === 'none') runBase(act);
        else if (step.step === 'desk') setFlow(input);
        else setMessage('Present the card to review.');
      })
      .catch(() => {
        if (!controller.current.signal.aborted) setMessage('Could not check this pass.');
      })
      .finally(() => {
        pending.current = false;
        if (!controller.current.signal.aborted) setBusy(false);
      });
  };
  function finish(result: Result) {
    const preflight = flow;
    setFlow(null);
    if (result.step === 'continue' && preflight && outcome.card) {
      ctx.release();
      ctx.runtime.checkIn(outcome.card, preflight.actionId, {
        preflight,
        continuation: result.continuation,
      });
    }
  }
  return { flow, busy, message, run, finish };
}
