import { validityOf } from '../../../shared/pass-view/validity.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { BadgePassFacts } from './repo-badge-reads.ts';

/** D3: not F8-visible (voided, removed, deleted, quarantined, mid-transfer, template or connection gone), voided or expired. */
export function passActive(ctx: ServiceContext, orgId: string, facts: BadgePassFacts): boolean {
  if (!facts.visible) return false;
  let passJson: { voided?: unknown; expirationDate?: unknown } = {};
  if (facts.passJson !== null) {
    try {
      passJson = JSON.parse(facts.passJson) as typeof passJson;
    } catch (error) {
      // A pass.json that does not parse cannot show it is valid: inert.
      ctx.log.warn('scan.badge_pass_json', { orgId, code: 'PASS_JSON_INVALID', error });
      return false;
    }
  }
  return validityOf(passJson, ctx.clock.now()).status === 'active';
}
