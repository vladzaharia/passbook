import { tenantCheck } from '../../platform/authority-cond.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { stopScopeCheck } from '../people/repo-profile-stop.ts';
import type { ScanActor } from '../scan/actor.ts';
import { bindingCheck } from '../scan/repo-presentation-proof.ts';
import { scanWriteGrant } from '../scan/scan-write-grant.ts';
import type { KioskDeskOpen } from './profile-desk-types.ts';
import { basicCaseChecks } from './repo-profile-desk-cases.ts';

export function kioskDeskDecisionGuard(
  ctx: ServiceContext,
  actor: ScanActor,
  kiosk: KioskDeskOpen,
  caseId: string,
  action: 'skip' | 'reset',
  now: number,
) {
  const p = kiosk.presentation;
  return scanWriteGrant(ctx, actor, {
    purpose:
      action === 'skip' ? 'org_mode.scan.profile_desk_skip' : 'org_mode.scan.profile_desk_reset',
    now,
    target: kiosk.handoff.attempt.passId,
    checks: [
      ...(kiosk.stop ? [stopScopeCheck(kiosk.stop, now)] : []),
      ...(!p
        ? basicCaseChecks(kiosk, caseId, now)
        : [
            ...p.manager.bindingChecks,
            bindingCheck(p, now),
            tenantCheck(
              'stale',
              `EXISTS(SELECT 1 FROM kiosk_profile_desk_cases k
        JOIN scan_presentations s ON s.org_id={org} AND s.mode={mode} AND s.pass_id=k.pass_id AND s.id=k.presentation_id
        WHERE k.org_id={org} AND k.mode={mode} AND k.case_id=? AND k.pass_id=? AND s.id=? AND s.state='used' AND s.expires_at>? AND EXISTS(SELECT 1 FROM nfc_tag_sun n JOIN nfc_tag_keysets ks ON ks.id=n.keyset_id AND ks.disabled_at IS NULL JOIN nfc_tag_keys kv ON kv.keyset_id=n.keyset_id AND kv.version=n.key_version AND kv.state<>'retired' WHERE n.tag_id=s.tag_id AND n.ctr=s.counter AND n.keyset_id=s.keyset_id AND n.key_version=s.key_version))`,
              [caseId, p.passId, p.id, now],
            ),
          ]),
    ],
  });
}
