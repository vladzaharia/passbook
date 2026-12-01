import type { ChangeObserver } from './sync-apply.ts';
import type { ApplyExtra, ChangeItemResult } from './sync-fetch.ts';

export async function finishObservedChange(
  observer: ChangeObserver,
  index: number,
  token: string,
  result: ChangeItemResult,
  ref: string,
  extra: ApplyExtra,
): Promise<void> {
  if (typeof result === 'string') {
    await observer.finish(index, token, result);
  } else if ('outcome' in result) {
    if (result.outcome === 'release_blocked') {
      const proven =
        result.effectFree === true && extra.release?.kind === 'blocked' && !extra.passes.get(ref);
      await observer.finish(index, token, proven ? 'blocked' : 'uncertain', result.releaseBlocked);
    } else if (
      (result.outcome === 'fenced' || result.outcome === 'deferred') &&
      result.effectFree === true
    ) {
      // Lost before any effect: the item goes back to pending and the job retries it.
      await observer.finish(index, token, 'retry');
    } else if (
      result.outcome === 'invalid' ||
      result.outcome === 'fenced' ||
      result.outcome === 'deferred'
    ) {
      await observer.finish(index, token, 'uncertain');
    } else {
      await observer.finish(index, token, 'success');
    }
  } else {
    await observer.finish(
      index,
      token,
      result.code === 'INVALID_PAYLOAD' ? 'failed' : 'retry',
      result.code,
    );
  }
}
