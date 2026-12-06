import { PASS_STYLES } from '../passkit/types.ts';
import { LIVE_CODE_COPY } from './copy/live-code.ts';

/** The reserved field keys of the LiveCode explainer (back, and the info group); a template field of either is replaced. */
export const LIVE_CODE_FIELD_KEY = 'live-code';
export const LIVE_CODE_INFO_KEY = 'live-code-info';

/**
 * The LiveCode field, first in `backFields` and (where the style has the group) `additionalInfoFields`,
 * in place. The pass build and the simulator both call this, so the preview shows what the wallet shows.
 */
export function withLiveCodeFields(json: Record<string, unknown>): void {
  const field = (key: string) => ({
    key,
    label: LIVE_CODE_COPY.name,
    value: LIVE_CODE_COPY.detail,
  });
  for (const style of PASS_STYLES) {
    const dict = json[style];
    if (!dict || typeof dict !== 'object') continue;
    const d = dict as Record<string, unknown>;
    const groups: [string, string][] = [['backFields', LIVE_CODE_FIELD_KEY]];
    if (style === 'eventTicket' || style === 'posterGeneric')
      groups.push(['additionalInfoFields', LIVE_CODE_INFO_KEY]);
    for (const [group, key] of groups) {
      const rest = (Array.isArray(d[group]) ? (d[group] as { key?: unknown }[]) : []).filter(
        (f) => f?.key !== LIVE_CODE_FIELD_KEY && f?.key !== LIVE_CODE_INFO_KEY,
      );
      d[group] = [field(key), ...rest];
    }
  }
}
