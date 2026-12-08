import type { ResolvedTemplate } from '../../../passkit/template/registry.ts';
import type { ResolvedScanAction, ResolvedScanManifest } from '../../../shared/scan-defaults.ts';
import type { LiveRingRow } from './live-ring.ts';
import type { Candidate } from './repo-lookup.ts';

/** What a customer body reads of the template the scan already evaluated: its words, actions and stamp counter. */
export interface FoundWords {
  verdict: LiveRingRow['verdict'];
  actions: readonly ResolvedScanAction[];
  stampsInput: string | null;
}

/** The template's own words, set apart from their glyphs and subs; absent when it sets none. */
export function verdictWordsOf(
  verdict:
    | { in?: { word?: string }; out?: { word?: string }; value?: { word?: string } }
    | undefined,
): LiveRingRow['verdict'] {
  if (!verdict) return undefined;
  const words = {
    ...(verdict.in?.word ? { in: verdict.in.word } : {}),
    ...(verdict.out?.word ? { out: verdict.out.word } : {}),
    ...(verdict.value?.word ? { value: verdict.value.word } : {}),
  };
  return Object.keys(words).length ? words : undefined;
}

const remembered = new WeakMap<Candidate, FoundWords>();

/**
 * Keep the evaluated template's words beside the candidate the act hands back as `evaluatedSnapshot`,
 * in memory for this request only, so the outcome's customer body needs no second read of the template.
 */
export function rememberFoundWords(
  candidate: Candidate,
  found: { scan: ResolvedScanManifest; template: ResolvedTemplate },
): void {
  remembered.set(candidate, {
    verdict: verdictWordsOf(found.scan.display?.customer?.verdict),
    actions: found.scan.actions,
    stampsInput: found.template.manifest.stamps?.input ?? null,
  });
}

export const foundWordsOf = (candidate: Candidate | null | undefined): FoundWords | undefined =>
  candidate ? remembered.get(candidate) : undefined;
