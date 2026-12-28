import { UsersRound } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import {
  type AdmissionParty,
  PartyResultSchema,
  PartyReviewSchema,
} from '../../../shared/contracts/scan-parties.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanApi } from '../api/scan-api.ts';
import type { ScanInput } from '../input/types.ts';
import { partyInput } from '../machine/party-input.ts';
import type { Counts } from '../machine/types.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { ActionButton } from './action-button.tsx';

type Review = z.infer<typeof PartyReviewSchema>;

function partyDetails(review: Review) {
  const tickets = review.admitted - 1 - review.included;
  const parts: string[] = [];
  if (review.included) parts.push(`${review.included} included`);
  if (tickets) parts.push(tickets === 1 ? '1 ticket' : '2 tickets');
  return parts.join(' · ');
}

interface Props {
  api: ScanApi;
  input: ScanInput;
  runtime: Pick<ScanRuntime, 'visit' | 'claims'>;
  done: () => void;
  onCounts?: (counts: Counts) => void;
  configRev?: number;
  scope?: string;
  tagCheck?: 'basic' | 'secure' | undefined;
}

export function PartyDock(props: Props) {
  return usePartyDock(props);
}

/** A resize can move the buttons between the sheet and tray during confirmation. Only a new read
 * or a change of authority should clear the selection or its pending retry. */
export function usePartyDock(props: Props | null) {
  const key = props ? `${props.scope ?? ''}:${props.input.id}` : null;
  const [lastKey, setLastKey] = useState(key);
  const [selection, setSelection] = useState<{
    review: Review;
    input: AdmissionParty['input'];
    generation: number;
  }>();
  const review = selection?.review;
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<AdmissionParty>();
  const [result, setResult] = useState<string>();
  const active = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    active.current = controller;
    return () => {
      active.current = null;
      controller.abort();
    };
  }, [key]);
  if (key !== lastKey) {
    setLastKey(key);
    setSelection(undefined);
    setBusy(false);
    setRetry(undefined);
    setResult(undefined);
    return null;
  }
  if (!props) return null;
  const { api, input, runtime, done, tagCheck, onCounts, configRev } = props;
  function finish(status: string) {
    setSelection(undefined);
    setRetry(undefined);
    setResult(status);
  }
  async function refreshCounts(signal: AbortSignal, stillCurrent: () => boolean) {
    if (!onCounts || configRev === undefined) return;
    // The receipt is final. If this read fails, the ready screen's usual poll can catch up.
    let counts: Counts;
    try {
      counts = await api.stats({ signal });
    } catch {
      if (stillCurrent()) logNativeCode('scan.party_counts_unavailable');
      return;
    }
    if (stillCurrent() && counts.configRev === configRev) onCounts(counts);
  }
  async function submit() {
    const controller = active.current;
    const read = selection?.input ?? partyInput(input);
    if (!controller || busy || !read || result) return;
    const visit = runtime.visit;
    const generation = visit?.generation();
    const stillCurrent = () => !controller.signal.aborted && generation === visit?.generation();
    if (!visit || generation === undefined || (selection && selection.generation !== generation))
      return finish('See desk');
    setBusy(true);
    let body: AdmissionParty | undefined;
    let release: (() => void) | null = null;
    let replay = false;
    try {
      if (!review) {
        const original = structuredClone(read);
        const next = await api.request('POST', '/parties/review', PartyReviewSchema, original, {
          signal: controller.signal,
          sensitive: true,
        });
        if (stillCurrent()) setSelection({ review: next, input: original, generation });
      } else {
        const { approvalId, idempotencyKey } = review;
        const proof =
          retry || 'tag' in read
            ? {}
            : await visit.startParty(
                { partyApproval: approvalId, idempotencyKey, input: read, actionId: 'check_in' },
                controller.signal,
              );
        if (!stillCurrent()) return;
        if (!proof) return finish('See desk');
        release = runtime.claims.acquire('presentation', {
          read: () => {},
          reset: () => controller.abort(),
        });
        if (!release) return finish('See desk');
        body = retry ?? { approvalId, idempotencyKey, input: read, actionId: 'check_in', ...proof };
        const receipt = await api.request('POST', '/parties', PartyResultSchema, body, {
          signal: controller.signal,
          sensitive: true,
        });
        if (stillCurrent()) {
          if (receipt.counts) onCounts?.(receipt.counts);
          replay = receipt.replay;
          finish(receipt.replay ? 'Already admitted' : `Admitted ${receipt.admitted}`);
        }
      }
    } catch (error) {
      if (!stillCurrent()) return;
      if (body && error instanceof ScanApiError && (error.status === 0 || error.status >= 500)) {
        setRetry(body);
      } else finish('See desk');
    } finally {
      release?.();
      if (active.current === controller) {
        if (!stillCurrent()) finish('See desk');
        setBusy(false);
      }
    }
    if (replay && stillCurrent()) void refreshCounts(controller.signal, stillCurrent);
  }
  return (
    <>
      {result ? (
        <span role="status" className="flex min-w-0 flex-1 items-center justify-center">
          {result}
        </span>
      ) : (
        <ActionButton
          primary
          variant="filled"
          disabled={busy}
          aria-label={
            retry
              ? 'Retry admission'
              : review
                ? `Admit ${review.admitted} ${partyDetails(review)}`
                : undefined
          }
          onClick={() => void submit()}
        >
          <UsersRound aria-hidden size={20} className="scan-dock-icon-extra" />
          {retry ? (
            'Retry admission'
          ) : review ? (
            <span className="grid justify-items-center">
              <span>Admit {review.admitted}</span>
              <span className="text-xs leading-4">{partyDetails(review)}</span>
            </span>
          ) : tagCheck ? (
            <span className="grid justify-items-center">
              <span>Review party</span>
              <span className="text-xs leading-4">
                Check {tagCheck === 'basic' ? 'Basic tag' : 'TrueTag'}
              </span>
            </span>
          ) : (
            'Review party'
          )}
        </ActionButton>
      )}
      <ActionButton
        shape="fixed"
        disabled={busy}
        onClick={() => {
          active.current?.abort();
          done();
        }}
      >
        {result ? 'Done' : retry ? 'Close' : 'Cancel'}
      </ActionButton>
    </>
  );
}
