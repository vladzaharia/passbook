import { ownBrandParts } from '../../../passkit/template/brand.ts';
import { effectiveChannels } from '../../../shared/channels.ts';
import { CHANNELS, type Channel } from '../../../shared/contracts/channels.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import type { SetupChannel, SetupTemplate } from '../../../shared/contracts/pass-setup.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { parsePolicy, toCapability } from '../channels/repo.ts';
import type { levels } from '../channels/service.ts';
import { artHashesOf, placeholderSlots } from '../passes/branding.ts';
import { policiesOf, setupTemplateRows } from './repo-pass-setup.ts';
import { capabilitiesOf, releasedVersionsOf, sourceAssetsOf } from './repo-pass-setup-batch.ts';

/** Templates with their own channel view, and the per-channel template counts. */
export async function loadTemplates(
  ctx: ServiceContext,
  orgId: string,
  mode: Mode,
  upper: Awaited<ReturnType<typeof levels>>,
): Promise<{ templates: SetupTemplate[]; counts: Record<Channel, SetupChannel['templates']> }> {
  const db = ctx.env.DB;
  const [rows, policies] = await Promise.all([
    setupTemplateRows(db, orgId),
    policiesOf(db, orgId, mode),
  ]);
  const counts = Object.fromEntries(
    CHANNELS.map((c) => [c, { on: 0, off: 0, never: 0, total: rows.length }]),
  ) as Record<Channel, SetupChannel['templates']>;
  const ids = rows.map((r) => r.id);
  const released = await releasedVersionsOf(db, orgId, mode, ids);
  const [caps, sources] = await Promise.all([
    capabilitiesOf(
      db,
      orgId,
      rows.map((r) => ({ id: r.id, version: released.get(r.id) ?? r.active_version })),
    ),
    sourceAssetsOf(db, orgId, ids),
  ]);
  const templates = rows.map((row): SetupTemplate => {
    const cap = caps.get(row.id) ?? toCapability(null);
    const stored = policies.get(row.id);
    const policy = stored ? parsePolicy(stored) : null;
    const inputs = {
      ...upper,
      capability: {
        ...(cap.google ? {} : { google: 'no_design' as const }),
        ...(cap.samsung ? {} : { samsung: 'no_design' as const }),
      },
      template: policy,
      defaults: cap.defaults,
      pass: {},
      retired: {},
    };
    // The template's own state, whatever stops the channel above it.
    const own = effectiveChannels({ ...inputs, platform: {}, entitlement: {}, org: {} });
    for (const c of CHANNELS) {
      const status = own[c];
      if (status.reason === 'never') counts[c].never += 1;
      else if (status.on) counts[c].on += 1;
      else counts[c].off += 1;
    }
    const assets = row.assets ? (JSON.parse(row.assets) as { slot: string; sha1: string }[]) : [];
    const placeholders = placeholderSlots(row.id, assets, artHashesOf(sources.get(row.id) ?? []));
    return {
      id: row.id,
      name: row.name,
      ownBrand: ownBrandParts({ brand: row.brand ? JSON.parse(row.brand) : undefined }),
      placeholders: placeholders.filter((s): s is 'logo' | 'icon' => s === 'logo' || s === 'icon'),
      channels: effectiveChannels(inputs),
    };
  });
  return { templates, counts };
}
