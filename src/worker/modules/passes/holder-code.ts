import type { Context } from 'hono';
import type { HolderCodeDto } from '../../../shared/contracts/holder-code.ts';
import { BARCODE_FORMATS } from '../../../shared/pass-view/barcode.ts';
import { rollingWorksUpToS } from '../../../shared/rolling-code.ts';
import type { AppBindings } from '../../platform/context.ts';
import { AppError, ForbiddenError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { presentationCodeSvg } from '../../ssr/presentation-code.tsx';
import { channelGate, type HolderChannels } from '../channels/gate.ts';
import { canPresent, type PresentationBarcode } from '../public/presentation.ts';
import { passJsonAtVersion } from '../public/repo.ts';
import { guardLinkedOutlet } from './linked-delivery.ts';
import type { Pass } from './repo.ts';
import { getOrg } from './repo-read-issuance.ts';
import { mintRolling, scanCodeBarcodeIndexes } from './rolling-emit.ts';
import { SCAN_CODE_SENTINEL } from './scan-code-at-rest.ts';
import { readStoredPassJson } from './stored-pass-json.ts';

/** Headroom for scan latency and an online door's queue: the page hides a code this long before it stops verifying. */
const HEADROOM_MS = 15_000;
/** Spread of the next fetch, so a venue's pages do not all ask on the same millisecond. */
const JITTER_MS = 2000;

/** The one refusal of every code route: no caller can tell an unknown link from a pass that does not roll. */
export const holderCodeNotFound = () =>
  new NotFoundError('This code is not available.', 'HOLDER_CODE_NOT_FOUND');

/** Runs `lookup`; any not-found or forbidden refusal inside it becomes the one uniform 404. */
export async function uniformHolderCode<T>(lookup: () => Promise<T>): Promise<T> {
  try {
    return await lookup();
  } catch (error) {
    if (error instanceof AppError && (error.status === 404 || error.status === 403))
      throw holderCodeNotFound();
    throw error;
  }
}

/** Browsers send `Sec-Fetch-Site` on every fetch; a cross-site or same-site page may not ask for a code. */
export function assertSameOriginFetch(c: Context<AppBindings>): void {
  const site = c.req.header('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none')
    throw new ForbiddenError('Cross-origin requests are not allowed.', 'CSRF_ORIGIN');
}

/** The scan-code barcode's own symbology, so the live code draws as the static one did. */
function codeBarcode(json: Record<string, unknown>, scanCode: string, message: string) {
  // The stored form holds the sentinel where the code sits once the placeholder is on.
  const at = [scanCode, SCAN_CODE_SENTINEL]
    .map((n) => scanCodeBarcodeIndexes(json, n)[0])
    .find((i) => i !== undefined);
  const entry = (
    at === undefined
      ? undefined
      : at === -1
        ? json.barcode
        : (json.barcodes as Record<string, unknown>[])[at]
  ) as Record<string, unknown> | undefined;
  const known =
    typeof entry?.format === 'string' && Object.hasOwn(BARCODE_FORMATS, entry.format)
      ? { format: entry.format, ...BARCODE_FORMATS[entry.format] }
      : { format: 'PKBarcodeFormatQR', ...BARCODE_FORMATS.PKBarcodeFormatQR };
  return {
    format: known.format,
    bcid: known.bcid,
    message,
    square: known.square,
    encoding: 'utf-8',
  } as PresentationBarcode;
}

/**
 * The single access decision of a live code: every 404 rule lives here, so a later per-template sign-in
 * requirement joins it in one place. Returns the pass's stored JSON; throws the uniform 404 otherwise.
 * 404 when the pass does not roll, cannot be presented, has the mobile channel off, belongs to a suspended
 * org (authority-epochs Rule 4), or is a linked staff badge and `withholdLinked` is set.
 */
export async function holderCodeAccess(
  ctx: ServiceContext,
  pass: Pass,
  req: { withholdLinked: boolean; channels?: HolderChannels },
): Promise<Record<string, unknown>> {
  // A caller that already read the channels passes them, so one read decides everything it shows.
  if (req.channels) {
    if (!req.channels.effective.mobile.on)
      throw new NotFoundError('This is not available.', 'CHANNEL_OFF');
  } else await channelGate(ctx, pass, 'mobile');
  if ((await getOrg(ctx.env.DB, pass.orgId))?.status !== 'active') throw holderCodeNotFound();
  const raw = await passJsonAtVersion(ctx.env.DB, pass.id, pass.version);
  const json = raw ? (readStoredPassJson(raw) as Record<string, unknown>) : null;
  if (!json || !canPresent(pass, json, ctx.clock.now())) throw holderCodeNotFound();
  if (req.withholdLinked && (await guardLinkedOutlet(ctx, pass, 'withhold')).linked)
    throw holderCodeNotFound();
  return json;
}

/**
 * Whether the holder may be shown the typed QuadCode of this pass: only where the code route would answer, since
 * showing the code is showing the barcode. The same gate as `holderCodeAccess`, never a second copy of it.
 */
export async function holderQuadShown(
  ctx: ServiceContext,
  pass: Pass,
  req: { withholdLinked: boolean; channels?: HolderChannels },
): Promise<boolean> {
  try {
    await holderCodeAccess(ctx, pass, req);
    return true;
  } catch (error) {
    if (error instanceof AppError && error.status === 404) return false;
    throw error;
  }
}

/** The barcode of a portal pass is kept only for a presentable pass whose mobile channel is on; Q follows it. */
export function barcodeShown(presentationEligible: boolean, mobileOn: boolean): boolean {
  return presentationEligible && mobileOn;
}

/**
 * A door view's model for rendering: the live view only where the code route would answer, else the plain
 * view. `rolling` stays as it was for the headers (a rolling pass is never saved).
 */
export async function gateLiveView<T extends { rolling: boolean }>(
  ctx: ServiceContext,
  pass: Pass,
  model: T,
  req: { withholdLinked: boolean },
): Promise<{ view: T; rolling: boolean }> {
  if (!model.rolling) return { view: model, rolling: false };
  try {
    await holderCodeAccess(ctx, pass, req);
    return { view: model, rolling: true };
  } catch (error) {
    if (error instanceof AppError && error.status === 404) {
      return { view: { ...model, rolling: false }, rolling: true };
    }
    throw error;
  }
}

/**
 * The live web (`W`) code of a rolling pass as a drawing and two relative durations, after
 * `holderCodeAccess`. Nothing is logged per call and the value is never logged. The caller proves the bearer
 * or owner first.
 */
export async function holderLiveCode(
  ctx: ServiceContext,
  pass: Pass,
  req: { withholdLinked: boolean },
): Promise<HolderCodeDto> {
  const json = await holderCodeAccess(ctx, pass, req);
  let drawing: string | null;
  let mint: Awaited<ReturnType<typeof mintRolling>>;
  try {
    mint = await mintRolling(ctx, pass, 'W');
    if (!mint) throw holderCodeNotFound();
    drawing = presentationCodeSvg(codeBarcode(json, mint.scanCode, mint.value));
    if (!drawing) throw new Error('code cannot be drawn');
  } catch (error) {
    if (error instanceof AppError && error.status === 404) throw error;
    ctx.log.error('holder.rolling_mint_failed', {
      orgId: pass.orgId,
      code: error instanceof AppError ? error.code : 'HOLDER_CODE_MINT_FAILED',
    });
    throw new AppError('HOLDER_CODE_MINT_FAILED', 500, 'The code is not available. Try again.');
  }
  const now = ctx.clock.now();
  const nextAt = mint.stepStartMs + mint.periodS * 1000;
  const lastAt = mint.stepStartMs + rollingWorksUpToS(mint.periodS) * 1000;
  const jitter = [...ctx.ids.token(4)].reduce((n, ch) => n + ch.charCodeAt(0), 0) % (JITTER_MS + 1);
  return {
    svg: drawing,
    refreshInMs: Math.max(0, nextAt - now) + jitter,
    validForMs: Math.max(1, lastAt - HEADROOM_MS - now),
  };
}
