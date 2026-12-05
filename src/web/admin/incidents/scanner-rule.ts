import { SCANNER_NOTICE_RULE } from '@/shared/contracts/status.ts';
import { NOTICE_IMPACT } from '@/shared/copy/notices.ts';
import { affectsScanning } from '@/shared/notices.ts';
import { componentLabel } from './labels.ts';

const list = (items: string[]) => items.join(' or ');

/** The rule that puts a notice on scanners, in words, read from `SCANNER_NOTICE_RULE` and `affectsScanning`. */
export function scannerRuleReason(
  sentence: (anyImpact: string, seriousOnly: string, impacts: string) => string,
): string {
  const impacts = (['notice', 'degraded', 'outage'] as const)
    .filter((i) => SCANNER_NOTICE_RULE.seriousOnly.every((c) => affectsScanning(c, i)))
    .map((i) => NOTICE_IMPACT[i]);
  return sentence(
    list(SCANNER_NOTICE_RULE.anyImpact.map(componentLabel)),
    list(SCANNER_NOTICE_RULE.seriousOnly.map(componentLabel)),
    list(impacts),
  );
}
