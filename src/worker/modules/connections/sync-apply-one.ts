import type { UpstreamRecord } from '../../connectors/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { applyInboundDelete } from './ops-inbound.ts';
import type { Incoming } from './record-helpers.ts';
import { applyIncoming, type Totals } from './records.ts';
import type { ConnectionRow } from './repo.ts';
import type { Failure, Prepared } from './runtime.ts';
import {
  type ApplyExtra,
  type ChangeItemResult,
  fetchAndApply,
  recordOutcome,
} from './sync-fetch.ts';
import type { RetainedItemOptions } from './sync-retained.ts';

/** One change: a deletion, a missing ref, an embedded record, or a bare ref that is fetched. */
export async function applyOne(
  sctx: ServiceContext,
  workConn: ConnectionRow,
  prep: Prepared,
  change: {
    ref: string;
    record?: UpstreamRecord | undefined;
    deleted?: boolean;
    missing?: boolean;
  },
  itemOptions: Parameters<typeof applyIncoming>[4],
  retained: RetainedItemOptions,
  totals: Totals,
  failures: { first: Failure | null },
  extra: ApplyExtra,
): Promise<ChangeItemResult> {
  let result: ChangeItemResult;
  if (change.deleted) {
    result = await applyInboundDelete(sctx, workConn, change.ref, itemOptions);
    recordOutcome(totals, extra, result);
  } else if (change.missing) {
    result = await applyIncoming(sctx, workConn, change.ref, { kind: 'missing' }, itemOptions);
    recordOutcome(totals, extra, result);
  } else if (change.record) {
    const incoming: Incoming = { kind: 'record', record: change.record };
    result = await applyIncoming(sctx, workConn, change.ref, incoming, itemOptions);
    recordOutcome(totals, extra, result);
  } else {
    result = await fetchAndApply(
      sctx,
      workConn,
      prep,
      change.ref,
      'connection',
      totals,
      failures,
      extra,
      retained,
    );
  }
  return result;
}
