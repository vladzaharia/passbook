import type { ConfirmCopy } from '../../lib/confirms.ts';
import {
  deleteSandboxConfirm,
  resetSandboxConfirm,
  startOverSandboxConfirm,
} from '../../lib/confirms-developer.ts';
import type { Operation } from '../../ui/operation/types.ts';
import {
  ActionError,
  freshCsrf,
  startDelete,
  startRecreate,
  startReset,
} from '../console/sandbox-actions.ts';
import { loadSession } from '../console/session.ts';
import { verify } from '../console/turnstile.ts';
import { startedOperation } from './operation.tsx';

/** The action is already under way: the id is the operation to follow. */
export class RunningError extends Error {
  readonly operationId: string;
  constructor(operationId: string, message: string) {
    super(message);
    this.operationId = operationId;
  }
}

export type Act = 'reset' | 'start-over' | 'delete';

export const ACT_COPY: Record<Act, ConfirmCopy> = {
  reset: resetSandboxConfirm,
  'start-over': startOverSandboxConfirm,
  delete: deleteSandboxConfirm,
};

/**
 * Starts one action: the Turnstile check (Delete has none), then the call. These are the person's own
 * (the server holds them to the session), so they carry the write token and no Workbench token. The
 * operation goes into the cache at once. One already running (another tab, a reload) is followed
 * instead of refused.
 */
export async function startAct(
  act: Act,
  host: HTMLElement | null,
  shown: (on: boolean) => void,
): Promise<Operation> {
  const session = await loadSession();
  if (session.kind === 'out' || session.kind === 'failed' || session.kind === 'none')
    throw new ActionError('Reload and try again.');
  try {
    let started: Operation;
    if (act === 'delete') started = await startDelete(freshCsrf(session.csrf));
    else {
      if (!session.siteKey || !host) throw new ActionError('Reload and try again.');
      host.replaceChildren();
      const token = await verify(host, session.siteKey, shown).catch(() => {
        throw new ActionError('The check did not pass. Try again.');
      });
      started =
        act === 'reset'
          ? await startReset(freshCsrf(session.csrf), token)
          : await startRecreate(freshCsrf(session.csrf), token);
    }
    startedOperation(started);
    return started;
  } catch (e) {
    if (e instanceof ActionError && e.operationId) throw new RunningError(e.operationId, e.message);
    throw e;
  }
}
