import { UsersRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { PartyResultSchema, PartyReviewSchema } from '../../../shared/contracts/scan-parties.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanInput } from '../input/types.ts';
import { ActionButton } from './action-button.tsx';

type Review = z.infer<typeof PartyReviewSchema>;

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
  const [controller] = useState(() => new AbortController());
  useEffect(() => () => controller.abort(), [controller]);
  async function submit() {
    if (busy || !input.code || result) return;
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
        <ActionButton primary variant="filled" disabled={busy} onClick={() => void submit()}>
          <UsersRound aria-hidden size={20} />
          {review ? `Admit ${review.admitted} · ${review.included} included` : 'Review party'}
        </ActionButton>
      )}
      <ActionButton shape="fixed" disabled={busy} onClick={done}>
        {result ? 'Done' : 'Cancel'}
      </ActionButton>
    </>
  );
}
