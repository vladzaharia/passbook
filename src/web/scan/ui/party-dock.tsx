import { UsersRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { PartyResultSchema, PartyReviewSchema } from '../../../shared/contracts/scan-parties.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanInput } from '../input/types.ts';
import { ActionButton } from './action-button.tsx';

type Review = z.infer<typeof PartyReviewSchema>;

function partyDetails(review: Review) {
  const tickets = review.admitted - 1 - review.included;
  const parts: string[] = [];
  if (review.included) parts.push(`${review.included} included`);
  if (tickets) parts.push(tickets === 1 ? '1 ticket' : '2 tickets');
  return parts.join(' · ');
}

export function PartyDock({
  api,
  input,
  done,
}: {
  api: ScanApi;
  input: ScanInput;
  done: () => void;
}) {
  const [review, setReview] = useState<Review>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string>();
  const active = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    return () => {
      active.current = null;
      controller.abort();
    };
  }, []);
  async function submit() {
    const controller = active.current;
    if (!controller || busy || !input.code || result) return;
    const read = { code: input.code, method: input.method };
    setBusy(true);
    try {
      if (!review) {
        const next = await api.request('POST', '/parties/review', PartyReviewSchema, read, {
          signal: controller.signal,
          sensitive: true,
        });
        if (!controller.signal.aborted) setReview(next);
      } else {
        const receipt = await api.request(
          'POST',
          '/parties',
          PartyResultSchema,
          {
            approvalId: review.approvalId,
            idempotencyKey: review.idempotencyKey,
            input: read,
            actionId: 'check_in',
          },
          { signal: controller.signal, sensitive: true },
        );
        if (!controller.signal.aborted)
          setResult(receipt.replay ? 'Already admitted' : `Admitted ${receipt.admitted}`);
      }
    } catch (error) {
      if (!controller.signal.aborted)
        setResult(error instanceof Error ? 'See desk' : 'Check entry');
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <>
      {result ? (
        <span role="status">{result}</span>
      ) : (
        <ActionButton
          primary
          variant="filled"
          disabled={busy}
          aria-label={review ? `Admit ${review.admitted} ${partyDetails(review)}` : undefined}
          onClick={() => void submit()}
        >
          <UsersRound aria-hidden size={20} className="scan-dock-icon-extra" />
          {review ? (
            <span className="grid justify-items-center">
              <span>Admit {review.admitted}</span>
              <span className="text-xs leading-4">{partyDetails(review)}</span>
            </span>
          ) : (
            'Review party'
          )}
        </ActionButton>
      )}
      <ActionButton shape="fixed" disabled={busy} onClick={done}>
        {result ? 'Done' : 'Cancel'}
      </ActionButton>
    </>
  );
}
