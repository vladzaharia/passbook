import type { z } from 'zod';
import type { PassJson, Personalization } from '../../../passkit/types.ts';
import type { OrgBrand } from '../../../shared/contracts/brand.ts';
import type { MyPassSchema, MyTag } from '../../../shared/contracts/index.ts';
import type { LivePaint } from '../../../shared/contracts/rolling-wallets.ts';
import { baseUrl } from '../../platform/env.ts';
import { AppError, ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type HolderChannels, holderChannels, holderChannelsMany } from '../channels/gate.ts';
import { voidedAt } from '../events/repo-voided.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { orgLiveCodePaint } from '../orgs/live-code-paint.ts';
import { assetNamesOf } from '../passes/detail.ts';
import { barcodeShown } from '../passes/holder-code.ts';
import { guardLinkedOutlet } from '../passes/linked-delivery.ts';
import { passLinkToken } from '../passes/pass-links.ts';
import { holderQuadCode, holderViewJson } from '../passes/rolling-holder.ts';
import { rollingWalletState } from '../passes/rolling-wallets.ts';
import type { StoredPassJson } from '../passes/scan-code-at-rest.ts';
import { stripStored } from '../passes/stored-pass-json.ts';
import { canPresent } from '../public/presentation.ts';
import { supportContacts } from '../public/service.ts';
import { quadCodeOfPass } from '../quad-codes/service.ts';
import { listWalletOffers } from '../wallet-providers/offers.ts';
import { walletIssuanceByProvider } from '../wallet-providers/provider-policy.ts';
import { bundleSnapshot } from './bundle.ts';
import { sameSnapshot } from './pass-snapshot.ts';
import * as repo from './repo.ts';
import { tagsByPass } from './repo-tags.ts';

export type MyPassDto = z.infer<typeof MyPassSchema>;

// A stuck pass is read on every list: the first log per pass is the error, repeats are warnings.
const logged = new Set<string>();
function logPassJson(ctx: ServiceContext, row: repo.MyPassRow, code: string, extra?: object) {
  const key = `${code}:${row.id}`;
  const repeat = logged.has(key);
  if (!repeat) {
    if (logged.size >= 1000) logged.clear();
    logged.add(key);
  }
  const data = { passId: row.id, orgId: row.org_id, version: row.version, code, ...extra };
  const event = code === 'MY_PASS_JSON_MISSING' ? 'me.pass_json_missing' : 'me.pass_json_invalid';
  if (repeat) ctx.log.warn(event, data);
  else ctx.log.error(event, data);
}

function logSealMissing(ctx: ServiceContext, row: repo.MyPassRow) {
  const key = `SCAN_CODE_SEAL_MISSING:${row.id}`;
  const repeat = logged.has(key);
  if (!repeat) {
    if (logged.size >= 1000) logged.clear();
    logged.add(key);
  }
  const data = { passId: row.id, orgId: row.org_id, code: 'SCAN_CODE_SEAL_MISSING' };
  if (repeat) ctx.log.warn('me.pass_seal_missing', data);
  else ctx.log.error('me.pass_seal_missing', data);
}

function parsePassJson(ctx: ServiceContext, row: repo.MyPassRow): Record<string, unknown> {
  if (!row.pass_json) {
    logPassJson(ctx, row, 'MY_PASS_JSON_MISSING');
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(row.pass_json);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      logPassJson(ctx, row, 'MY_PASS_JSON_INVALID');
      return {};
    }
    // Server-owned: the Apple device token must never reach the client.
    const { authenticationToken: _token, ...safe } = parsed as Record<string, unknown>;
    return safe;
  } catch (error) {
    // The parse error message quotes the pass.json (holder data): name only.
    logPassJson(ctx, row, 'MY_PASS_JSON_INVALID', {
      errorName: error instanceof Error ? error.name : 'unknown',
    });
    return {};
  }
}

const gateKey = (row: repo.MyPassRow) => ({
  id: row.id,
  orgId: row.org_id,
  mode: row.mode,
  templateId: row.template_id,
  templateVersion: row.template_version,
});

async function toPass(
  ctx: ServiceContext,
  row: repo.MyPassRow,
  tags: MyTag[],
  known?: HolderChannels,
  brandOf: (orgId: string, brandId: string) => Promise<OrgBrand> = (orgId, brandId) =>
    orgBrandOf(ctx, orgId, brandId),
): Promise<MyPassDto> {
  // A stored link that cannot be shown (logged by the reveal) lists without links: rotate it.
  // Null for a linked badge pass too: the page and image links embed the link token.
  const plainToken = await passLinkToken(
    ctx,
    { id: row.id, orgId: row.org_id, downloadToken: row.download_token },
    'view',
  ).catch((error: unknown) => {
    if (error instanceof AppError && error.code.startsWith('TOKEN_SEAL_')) return null;
    throw error;
  });
  const base = plainToken === null ? null : `${baseUrl(ctx.env)}/p/${plainToken}`;
  const brand = row.brand_id ? await brandOf(row.org_id, row.brand_id) : null;
  const stored = parsePassJson(ctx, row) as StoredPassJson;
  const { effective: channels, holderPrint } = known ?? (await holderChannels(ctx, gateKey(row)));
  const presentationEligible =
    row.org_status === 'active' &&
    canPresent(
      {
        status: row.status,
        removedAt: row.removed_at,
        deletedAt: row.deleted_at,
        testDataQuarantined: row.test_data_quarantined !== 0,
      },
      { voided: stored.voided, expirationDate: stored.expirationDate },
      ctx.clock.now(),
    );
  // One decision for the barcode, Q in the JSON and the top-level quadCode: decided before Q is opened.
  const shown = barcodeShown(presentationEligible, channels.mobile.on);
  // The holder sees the code: opened from the seal while the stored JSON holds the placeholder.
  const passJson = (await holderViewJson(
    ctx,
    { id: row.id, orgId: row.org_id, scanCodeDigest: row.scan_code },
    stored,
    row.rolling === 1,
    undefined,
    !shown,
  ).catch((error: unknown) => {
    if (!(error instanceof AppError && error.code === 'SCAN_CODE_SEAL_MISSING')) throw error;
    // One pass without its sealed code lists without a barcode; the other passes still answer.
    logSealMissing(ctx, row);
    const { barcode: _one, barcodes: _many, ...rest } = stripStored(stored as PassJson);
    return rest;
  })) as PassJson;
  const readOnly = row.read_only === 1;
  const { linked } = await guardLinkedOutlet(
    ctx,
    { id: row.id, linkGeneration: row.link_generation },
    'withhold',
  );
  if (!shown) {
    delete passJson.barcode;
    delete passJson.barcodes;
  }
  // Never attach a replacement bearer capability to an older owned row.
  const walletOffers: MyPassDto['walletOffers'] = [];
  if (presentationEligible && plainToken !== null) {
    for (const { provider, href } of await listWalletOffers(ctx, row.id, channels)) {
      if (href === `/p/${plainToken}/wallet/${provider}`) {
        // Provider credentials and short-lived offer tokens stay server-side.
        walletOffers.push({ provider, href, installation: 'unknown' });
      }
    }
  }
  const assetNames = await assetNamesOf(ctx, {
    id: row.id,
    orgId: row.org_id,
    templateId: row.template_id,
    templateVersion: row.template_version,
    personalization: JSON.parse(row.personalization) as Personalization,
  });
  return {
    id: row.id,
    title: row.display_title,
    subtitle: row.display_subtitle,
    templateName: row.template_name,
    orgName: brand?.name ?? row.org_name,
    orgId: row.org_id,
    brand: brand
      ? {
          name: brand.name,
          logo: brand.logo && { url: brand.logo.path, w: brand.logo.w, h: brand.logo.h },
        }
      : null,
    status: row.status,
    mode: row.mode,
    modifiedAt: row.modified_at,
    voidedAt: row.status === 'voided' ? await voidedAt(ctx.env.DB, row.org_id, row.id) : null,
    removedAt: row.removed_at,
    removalMessage: row.removal_message,
    lastRefreshedAt: row.last_refreshed_at,
    refreshRequestedAt: row.refresh_requested_at,
    downloadUrl:
      base === null || readOnly || !channels.apple.on || linked ? null : `${base}/pass.pkpass`,
    pageUrl: base,
    presentationEligible,
    channels,
    holderPrint,
    walletOffers,
    walletIssuance: walletIssuanceByProvider(row.mode),
    passJson,
    assetBaseUrl: base === null ? null : `${base}/assets/`,
    assetNames,
    tags,
    inWallet: row.registered === 1,
    readOnly,
  };
}

export async function listMyPasses(
  ctx: ServiceContext,
  userId: string,
  query: { cursor?: string; limit: number },
) {
  const rows = await repo.listMyPasses(ctx.env.DB, userId, query.cursor, query.limit);
  const page = rows.slice(0, query.limit);
  const tags = await tagsByPass(ctx.env.DB, userId, page, ctx.clock.now());
  const known = await holderChannelsMany(ctx, page.map(gateKey));
  // One brand read per distinct (org, brand) on the page, not four per pass.
  const brands = new Map<string, Promise<OrgBrand>>();
  const brandOf = (orgId: string, brandId: string) => {
    const key = `${orgId}:${brandId}`;
    const hit = brands.get(key) ?? orgBrandOf(ctx, orgId, brandId);
    brands.set(key, hit);
    return hit;
  };
  // The LiveCode paint is resolved once per (org, brand) on the page.
  const paints = new Map<string, Promise<LivePaint | null>>();
  const paintOf = (row: repo.MyPassRow) => {
    const key = `${row.org_id}:${row.brand_id ?? ''}`;
    // The brand read is shared with the pass build above: pass its accent, no second read.
    const hit =
      paints.get(key) ??
      (row.brand_id
        ? brandOf(row.org_id, row.brand_id).then((b) =>
            orgLiveCodePaint(ctx, row.org_id, row.brand_id, b.accent),
          )
        : orgLiveCodePaint(ctx, row.org_id, null));
    paints.set(key, hit);
    return hit;
  };
  const build = async (row: repo.MyPassRow): Promise<MyPassDto> => {
    const pass = await toPass(ctx, row, tags.get(row.id) ?? [], known.get(row.id), brandOf);
    return row.rolling === 1 ? { ...pass, livePaint: await paintOf(row) } : pass;
  };
  const built = await Promise.all(page.map(build));
  const snapshot = await repo.portfolioSnapshot(
    ctx.env.DB,
    userId,
    page.map((row) => row.id),
  );
  const byId = new Map(snapshot.current.map((row) => [row.id, row]));
  // A pass that changed during the reads (a refresh, a reissue) is built again from the newer
  // row; only one no longer owned or presentable leaves the page.
  const items = (
    await Promise.all(
      page.map(async (row, index) => {
        const current = byId.get(row.id);
        if (!current) return null;
        return sameSnapshot(row, current) ? built[index] : build(current);
      }),
    )
  ).filter((item): item is MyPassDto => item != null);
  const reissueRequired = await Promise.all(
    snapshot.reissueRequired.map(async ({ orgId, ...rest }) => {
      const { email, url } = await supportContacts(ctx, orgId);
      return { ...rest, support: { email, url } };
    }),
  );
  return {
    items,
    pendingRemovals: snapshot.pendingRemovals,
    reissueRequired,
    bundle: await bundleSnapshot(ctx, userId),
    nextCursor: rows.length > query.limit ? (page.at(-1)?.id ?? null) : null,
  };
}

export async function ownedRow(
  ctx: ServiceContext,
  userId: string,
  passId: string,
  read = repo.getMyPass,
) {
  const row = await read(ctx.env.DB, userId, passId);
  if (!row) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
  return row;
}

const DETAIL_READS = 3;

/** A pass that changes while it is built is read again; only one gone from the holder is a 404. */
export async function getMyPass(ctx: ServiceContext, userId: string, passId: string) {
  let row = await ownedRow(ctx, userId, passId, repo.getMyPassListed);
  for (let attempt = 1; ; attempt++) {
    const tags = await tagsByPass(ctx.env.DB, userId, [row], ctx.clock.now());
    const [pass, support] = await Promise.all([
      toPass(ctx, row, tags.get(row.id) ?? []),
      supportContacts(ctx, row.org_id, row.brand_id),
    ]);
    const current = await repo.getMyPassListed(ctx.env.DB, userId, passId);
    if (!current) throw new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');
    if (sameSnapshot(row, current)) {
      const rolling = await rollingWalletState(ctx, { id: row.id, orgId: row.org_id });
      const holder = { id: row.id, orgId: row.org_id, mode: row.mode };
      const quadCode = !barcodeShown(
        pass.presentationEligible === true,
        pass.channels?.mobile.on === true,
      )
        ? null
        : rolling
          ? await holderQuadCode(ctx, holder)
          : await quadCodeOfPass(ctx, { ...holder, scanCodeDigest: row.scan_code });
      const livePaint = rolling ? await orgLiveCodePaint(ctx, row.org_id, row.brand_id) : null;
      return { ...pass, support, rolling, quadCode, ...(livePaint ? { livePaint } : {}) };
    }
    if (attempt >= DETAIL_READS) {
      throw new ConflictError('This pass is changing. Reload in a moment.', 'PASS_CHANGING');
    }
    row = current;
  }
}
