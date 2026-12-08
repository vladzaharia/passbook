import type { ScanSession } from '../../../shared/contracts/scan-session.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { toFail } from '../api/to-fail.ts';
import { tagsPortOf } from '../assign/tags-port.ts';
import { sound } from '../sound/player.ts';
import { chipText } from './chip-text.ts';
import { draftPortOf } from './draft-port.ts';
import { focusTarget } from './focus-target.ts';
import { scanId } from './id.ts';

/** The store ports that depend on nothing the runtime builds later. */
export function staticStorePorts(
  session: ScanSession,
  api: ScanApi,
  notice: (text: string, polite?: boolean) => void,
) {
  return {
    draft: draftPortOf(session, api),
    tags: tagsPortOf(api),
    toFail,
    ids: { id: scanId },
    base: () => ({}),
    audio: { unlock: sound.unlock },
    sound,
    announce: notice,
    focus: focusTarget,
    chip: (chip: Parameters<typeof chipText>[0]) => notice(chipText(chip)),
    celebrate: () => undefined,
  };
}
