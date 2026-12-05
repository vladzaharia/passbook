import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { FILTER_RUN_MAX, type PassFilter } from '@/shared/contracts/pass-selection.ts';
import type { SessionResponse } from '@/shared/contracts/session.ts';
import { errorMessage, isApiError, UserMessageError } from '../../lib/errors.ts';
import { sessionQuery } from '../../lib/session.ts';
import { isStepUp } from '../../lib/step-up.ts';
import { toast } from '../../ui/index.ts';
import { passKeys, useBulkPassAction } from './api.ts';
import { useStartBulkRun } from './find-api.ts';
import { canonical } from './find-query.ts';
import { fingerprint, newKey } from './format.ts';
import { BULK_RUN_ACTIVE, UNVOID_INVALID, UNVOID_REFUSED, unvoidSummary } from './unvoid-copy.ts';

export type BulkAction = 'void' | 'unvoid' | 'send_email' | 'remove';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a request refused whole says: nothing ran, so nothing needs checking. "" shows nothing. */
function refusal(action: BulkAction, error: unknown): string | undefined {
  if (!isApiError(error)) return undefined;
  // The step-up dialog is the message.
  if (isStepUp(error)) return '';
  if (error.status === 403) return errorMessage(error);
  if (error.code === 'BULK_RUN_ACTIVE') return BULK_RUN_ACTIVE;
  if (action === 'unvoid' && UNVOID_REFUSED[error.code]) return UNVOID_REFUSED[error.code];
  if (error.status !== 422) return undefined;
  if (action === 'unvoid' && error.code === 'VALIDATION') return UNVOID_INVALID;
  return error.message;
}

/**
 * The selection bar's one action runner: filter selections over the inline limit start a
 * background run, the rest go through the inline bulk call and report done and skipped counts.
 */
export function useSelectionRun({
  operable,
  orgId,
  ids,
  all,
  onClear,
  onRun,
}: {
  operable: boolean;
  orgId: string | undefined;
  ids: string[];
  all?: { filter: PassFilter; count: number } | undefined;
  onClear: () => void;
  onRun?: ((id: string) => void) | undefined;
}) {
  const bulk = useBulkPassAction();
  const start = useStartBulkRun();
  const queryClient = useQueryClient();
  const emailKey = useRef<{ fp: string; key: string }>({ fp: '', key: newKey() });

  return async function run(action: BulkAction, message?: string) {
    if (!operable) throw new Error('Pass operation is not available in this organization.');
    const before = queryClient.getQueryData<SessionResponse>(sessionQuery.queryKey);
    if (!before?.authenticated) return;
    const userId = before.user.id;
    const stillCurrent = () => {
      const current = queryClient.getQueryData<SessionResponse>(sessionQuery.queryKey);
      return current?.authenticated === true && current.user.id === userId;
    };
    if (all && all.count > FILTER_RUN_MAX && orgId) {
      const run = await start
        .mutateAsync({
          action,
          ...(message ? { message } : {}),
          orgId,
          selection: { filter: all.filter, expectCount: all.count },
        })
        .catch(async (error: unknown) => {
          await queryClient.invalidateQueries({ queryKey: passKeys.all });
          const refused = refusal(action, error);
          throw refused !== undefined ? new UserMessageError(refused) : error;
        });
      if (!stillCurrent()) return;
      onRun?.(run.id);
      onClear();
      return;
    }
    const fp = fingerprint(all ? [canonical(all)] : [...ids].sort());
    if (emailKey.current.fp !== fp) emailKey.current = { fp, key: newKey() };
    const result = await bulk
      .mutateAsync({
        action,
        ...(all ? { selection: { filter: all.filter, expectCount: all.count } } : { ids }),
        ...(action === 'send_email' ? { key: emailKey.current.key } : {}),
        ...(message ? { message } : {}),
        ...(orgId ? { orgId } : {}),
      })
      .catch(async (error: unknown) => {
        if (!stillCurrent()) return undefined;
        await queryClient.invalidateQueries({ queryKey: passKeys.all });
        if (!stillCurrent()) return undefined;
        // Nothing ran: the count moved, and the message already says what to check.
        if (isApiError(error) && error.code === 'SELECTION_CHANGED')
          throw new UserMessageError(error.message);
        const refused = refusal(action, error);
        if (refused !== undefined) throw new UserMessageError(refused);
        throw new UserMessageError(
          `${errorMessage(error)} Some selected passes may already have been processed. Check their status before retrying.`,
        );
      });
    if (result) emailKey.current = { fp: '', key: newKey() };
    if (!result || !stillCurrent()) return;
    if (action === 'unvoid') {
      const text = unvoidSummary(result.done, result.skipped);
      if (result.skipped.length) toast.info(text);
      else toast.success(text);
      if (stillCurrent()) onClear();
      return;
    }
    const skipped = result.skipped.length ? `, ${result.skipped.length} skipped` : '';
    const text =
      action === 'void'
        ? `${plural(result.done, 'pass', 'passes')} processed for voiding`
        : action === 'remove'
          ? `${plural(result.done, 'pass', 'passes')} removed from Wallet`
          : `${plural(result.done, 'email', 'emails')} queued`;
    if (action === 'send_email') toast.info(`${text}${skipped}`);
    else toast.success(`${text}${skipped}`);
    if (!stillCurrent()) return;
    onClear();
  };
}
