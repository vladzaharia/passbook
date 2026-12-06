import { PASS_STYLES, type PassJson } from '../passkit/types.ts';
import { LIVE_CODE_COPY } from './copy/live-code.ts';
import { isPosterEventOnEveryTarget } from './pass-view/layout.ts';

/** The reserved field keys of the LiveCode explainer (back, and the info group); a template field of either is replaced. */
export const LIVE_CODE_FIELD_KEY = 'live-code';
export const LIVE_CODE_INFO_KEY = 'live-code-info';

/** Styles whose details sheet shows `additionalInfoFields` on every target: posterGeneric, and an event ticket that is a poster everywhere. */
function showsAdditionalInfo(json: Record<string, unknown>, style: string): boolean {
  return (
    style === 'posterGeneric' ||
    (style === 'eventTicket' && isPosterEventOnEveryTarget(json as PassJson))
  );
}

/**
 * The LiveCode explainer, once, first in its group and in place: `additionalInfoFields` on poster layouts,
 * `backFields` on every other style. The pass build and the simulator both call this, so the preview shows
 * what the wallet shows. A template field of either reserved key is replaced.
 */
export function withLiveCodeFields(json: Record<string, unknown>): void {
  for (const style of PASS_STYLES) {
    const dict = json[style];
    if (!dict || typeof dict !== 'object') continue;
    const d = dict as Record<string, unknown>;
    const [group, key] = showsAdditionalInfo(json, style)
      ? (['additionalInfoFields', LIVE_CODE_INFO_KEY] as const)
      : (['backFields', LIVE_CODE_FIELD_KEY] as const);
    for (const g of ['backFields', 'additionalInfoFields']) {
      if (!Array.isArray(d[g])) continue;
      d[g] = (d[g] as { key?: unknown }[]).filter(
        (f) => f?.key !== LIVE_CODE_FIELD_KEY && f?.key !== LIVE_CODE_INFO_KEY,
      );
    }
    const rest = Array.isArray(d[group]) ? (d[group] as unknown[]) : [];
    d[group] = [{ key, label: LIVE_CODE_COPY.name, value: LIVE_CODE_COPY.detail }, ...rest];
  }
}
