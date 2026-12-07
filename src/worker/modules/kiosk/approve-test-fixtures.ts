import { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import type { FlowKit } from '../scan/badge-flow-test-fixtures.ts';
import { codeOf, key } from '../scan/test-kit.ts';
import { kioskSettings } from './lookup-test-fixtures.ts';

export type Kiosk = Awaited<ReturnType<FlowKit['device']>>;

export const approveHelpers = (fk: () => FlowKit) => {
  const kiosk = async (staffSignIn = true, extra: Record<string, unknown> = {}) => {
    const s = await fk().kit.scanner({
      mode: 'live',
      eventId: fk().event.id,
      deviceRole: 'kiosk',
      templateIds: [fk().templateId],
      settings: { staffSignIn, kiosk: kioskSettings(), ...extra },
    });
    return { id: s.id, headers: s.headers };
  };
  const view = async (res: Response) => KioskViewSchema.parse(await res.json());
  const scan = (k: Kiosk, code: string, approves?: string) =>
    fk().post(k, '', {
      code,
      method: 'camera',
      scanId: key(),
      ...(approves ? { approves } : {}),
    });

  /** A guest scans twice: the second is refused as already done. `scanId` names that refusal. */
  async function refused(k: Kiosk) {
    const pass = await fk().kit.scanPass(fk().templateId);
    const code = codeOf(pass).code;
    await scan(k, code);
    fk().kit.clock.advance(1000);
    const scanId = key();
    const res = await fk().post(k, '', { code, method: 'camera', scanId });
    return { res, scanId };
  }

  const approvedAdmits = () =>
    fk().countOf(
      'audit_log',
      "action = 'scan.kiosk.admit' AND detail LIKE '%badge_approval%' AND org_id = ?",
      [fk().kit.org.id],
    );
  return { kiosk, view, scan, refused, approvedAdmits };
};
