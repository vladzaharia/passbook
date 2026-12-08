import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { useTagUi } from '../assign/use-tag-ui.tsx';
import type { ScanOutcome } from '../machine/types.ts';
import type { ScanRuntime } from '../platform/runtime.ts';
import { useDeviceKeyJob } from './use-device-key-job.tsx';

type TagUiArgs = Parameters<typeof useTagUi>[0];

/** The loop's tag layers: the assign card and the device key job, whose overlay wins the card slot. */
export function useLoopTags(
  o: TagUiArgs & { session: ScanSession; api: ScanApi; runtime: ScanRuntime },
  hub: Parameters<typeof useDeviceKeyJob>[0]['hub'],
  working: boolean,
  result: ScanOutcome | null,
) {
  const tags = useTagUi(o);
  const keyJob = useDeviceKeyJob({
    runtime: o.runtime,
    session: o.session,
    api: o.api,
    hub,
    busy: working || Boolean(result) || Boolean(tags.card),
  });
  return { tags, keyJob, tagCard: keyJob.card ?? tags.card };
}
