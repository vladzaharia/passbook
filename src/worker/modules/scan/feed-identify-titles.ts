import type { ScanRole } from '../../../passkit/types.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { HistoryPolicy } from './history-policy.ts';
import { currentPassPolicy } from './history-policy-current.ts';
import { manifestOf, privateValues } from './history-row-evidence.ts';
import type { IdentifyRaw } from './repo-identifies.ts';
import { loadManifests, type ManifestCache, type ManifestKey } from './repo-template-manifests.ts';

export interface IdentifyDisclosure {
  policy: HistoryPolicy;
  title: string | null;
}

/** The pass is current: not deleted, removed or quarantined, connection and release usable, wallet row valid, org active. */
export const passCurrent = (r: IdentifyRaw): boolean =>
  r.pass_ok === 1 && r.policy_extra_ok === 1 && r.projection_extra_ok === 1 && r.wallet_ok === 1;

const keysOf = (r: IdentifyRaw): ManifestKey[] =>
  r.pass_template_id
    ? [
        r.current_pinned_version,
        r.current_active_version,
        r.current_wallet_template_version,
      ].flatMap((version) =>
        version ? [{ orgId: r.org_id, templateId: r.pass_template_id as string, version }] : [],
      )
    : [];

/**
 * What a viewer may see of the pass behind each identify row, keyed by pass id: the scan history's
 * own policy, built from the pass's current pinned release. One manifest read serves the page.
 * A pass with no usable policy has no entry.
 */
export async function identifyDisclosures(
  ctx: ServiceContext,
  rows: readonly IdentifyRaw[],
  role: ScanRole | null,
): Promise<Map<string, IdentifyDisclosure>> {
  const found = new Map<string, IdentifyDisclosure>();
  const withPass = rows.filter((r) => r.pass_id !== null && r.pass_template_id && passCurrent(r));
  if (!role || !withPass.length) return found;
  const cache: ManifestCache = new Map();
  await loadManifests(ctx.env.DB, cache, withPass.flatMap(keysOf));
  await Promise.all(
    withPass.map(async (r) => {
      const passId = r.pass_id;
      if (passId === null || found.has(passId)) return;
      const manifest = (version: string | null | undefined) =>
        manifestOf(cache, r.org_id, r.pass_template_id ?? null, version ?? null);
      const result = await currentPassPolicy(ctx.env, {
        orgId: r.org_id,
        passId,
        role,
        personalization: r.current_personalization ?? null,
        currentPinned: manifest(r.current_pinned_version),
        currentActive: manifest(r.current_active_version),
        currentWallet: manifest(r.current_wallet_template_version),
        privateValues: privateValues({
          current_wallet_private_values: r.current_wallet_private_values ?? null,
          pass_serial: r.pass_serial ?? null,
          pass_auth_token: r.pass_auth_token ?? null,
          pass_download_token: r.pass_download_token ?? null,
          pass_web_service_url: r.pass_web_service_url ?? null,
          pass_scan_code: r.pass_scan_code ?? null,
          pass_external_id: r.pass_external_id ?? null,
          pass_holder_email: r.pass_holder_email ?? null,
        }),
      });
      if (result) found.set(passId, result);
    }),
  );
  return found;
}
