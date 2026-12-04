import { EMAIL_BADGE } from '../../../shared/email-art.ts';
import { PLATFORM_NAME } from '../../../shared/email-from-name.ts';
import { NATIVE_WALLET_BADGES } from '../../../shared/wallet-choice.ts';
import { emailBrandOf } from '../../email/brand.ts';
import { emailAssetUrl } from '../../email/buddy.ts';
import { renderBundleEmail } from '../../email/bundle.ts';
import { passEmailImages } from '../../email/pass-images.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { revealToken } from '../../platform/capability-token.ts';
import { baseUrl } from '../../platform/env.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { channelOn } from '../channels/gate.ts';
import { finishSent } from '../delivery/email-finish.ts';
import { orgFromName } from '../delivery/email-from.ts';
import { recordEmailOutcome, uncertainEmail } from '../delivery/email-outcome.ts';
import { replyToFor } from '../delivery/reply-to.ts';
import { hasDeliveryLease } from '../delivery/repo-binding.ts';
import type { OutboxRow } from '../delivery/repo-outbox-map.ts';
import { finishOutbox } from '../delivery/repo-outbox-processing.ts';
import { ATTEMPT_CANCEL_CODE, beginProviderAttempt } from '../delivery/repo-provider-attempt.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { isOrgActive } from '../orgs/active.ts';
import { orgBrandOf } from '../orgs/brand.ts';
import { holderOrgName } from '../passes/brand-layer.ts';
import { depsOf } from '../passes/deps.ts';
import { getOrg } from '../passes/repo-read-issuance.ts';
import { passImages, supportContacts } from '../public/service.ts';
import { captureEmail } from '../sandbox/capture.ts';
import { getOrgSettings, getPlatformSettings } from '../settings/service.ts';
import { bundleImages } from './assets.ts';
import { bundleBrandId } from './brand.ts';
import { BundleEmailIntentSchema, bundleEmailSnapshot, matchesBundle } from './email-binding.ts';
import { passDetails } from './email-detail.ts';
import { bundleChecks } from './repo-delivery-fence.ts';
import { bundleWalletHref, bundleWalletProvidersMany } from './wallet-links.ts';

/**
 * Sends a claimed outbox row whose payload names a bundle (`deliverEmail` hands it over once the
 * org and the recipient are checked). A test bundle never sends: its message is captured (modules/sandbox).
 */
export async function deliverBundleEmail(
  ctx: ServiceContext,
  claimed: { row: OutboxRow; lease: string; to: string },
): Promise<void> {
  const { row, lease, to } = claimed;
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  if (row.providerId) {
    await finishOutbox(db, row.id, lease, 'sent', now, null, row.providerId);
    return;
  }
  const parsed = BundleEmailIntentSchema.safeParse(row.payload.intent);
  if (
    !parsed.success ||
    row.payload.bundleId !== parsed.data.bundleId ||
    row.payload.to !== parsed.data.to ||
    to !== parsed.data.to ||
    row.orgId !== parsed.data.orgId ||
    row.passId !== parsed.data.members[0]?.passId
  ) {
    await finishOutbox(db, row.id, lease, 'cancelled', now, 'DELIVERY_UNBOUND');
    return;
  }
  const intent = parsed.data;
  // A key queues mail only to the holder of every member (email-queue.ts); refuse one that predates it.
  if (intent.actor?.kind === 'api_key' && intent.members.some((m) => m.holderEmail !== to)) {
    await finishOutbox(db, row.id, lease, 'cancelled', now, 'RECIPIENT_NOT_HOLDER');
    return;
  }
  const snapshot = await bundleEmailSnapshot(db, intent.bundleId);
  const first = snapshot?.passes[0];
  if (!snapshot || !first || !(await matchesBundle(ctx.env, snapshot, intent))) {
    await finishOutbox(db, row.id, lease, 'cancelled', now, 'DELIVERY_STALE');
    return;
  }
  const { bundle, passes } = snapshot;
  const bundleId = bundle.id;
  const stillCurrent = async () => {
    const [current, leased, active] = await Promise.all([
      bundleEmailSnapshot(db, bundleId),
      hasDeliveryLease(db, row.id, lease, ctx.clock.now()),
      isOrgActive(ctx, row.orgId),
    ]);
    if (!leased) return false;
    if (!active) {
      await finishOutbox(db, row.id, lease, 'cancelled', ctx.clock.now(), 'ORG_INACTIVE');
      return false;
    }
    if (!current || !(await matchesBundle(ctx.env, current, intent))) {
      await finishOutbox(db, row.id, lease, 'cancelled', ctx.clock.now(), 'DELIVERY_STALE');
      return false;
    }
    return true;
  };
  const base = baseUrl(ctx.env);
  let bundleToken: string;
  let firstToken: string;
  try {
    bundleToken = await revealToken(ctx.env, 'bundle', bundle.id, bundle.org_id, bundle.token);
    firstToken = await revealToken(ctx.env, 'pass', first.id, first.orgId, first.downloadToken);
  } catch (error) {
    if (!(error instanceof AppError) || !error.code.startsWith('TOKEN_SEAL_')) throw error;
    await finishOutbox(db, row.id, lease, 'cancelled', now, 'DELIVERY_STALE');
    return;
  }
  const brandId = bundleBrandId(snapshot.passes);
  const page = `${base}/b/${bundleToken}`;
  const [org, platform, settings, support, images] = await Promise.all([
    getOrg(db, bundle.org_id),
    getPlatformSettings(ctx),
    getOrgSettings(ctx, bundle.org_id),
    supportContacts(ctx, bundle.org_id, brandId),
    passImages(ctx, first).catch((error: unknown) => {
      ctx.log.warn('email.images_failed', { outboxId: row.id, code: 'EMAIL_IMAGES', error });
      return [];
    }),
  ]);
  const brand = await orgBrandOf(ctx, bundle.org_id, brandId);
  // A brand's replies go to its own address only when that is the org's confirmed reply-to; otherwise none.
  const replyTo = await replyToFor(
    ctx,
    bundle.org_id,
    brandId ? brand.supportEmail : settings['support.email'],
  );
  const { iconUrl } = passEmailImages(
    bundleImages(images, firstToken, bundleToken, first.id),
    base,
  );
  const appleOn = await Promise.all(passes.map((pass) => channelOn(ctx, pass, 'apple')));
  const addable = (pass: (typeof passes)[number]) =>
    pass.status === 'active' && pass.removedAt === null;
  const details = await passDetails(ctx, passes);
  const wallets = await bundleWalletProvidersMany(ctx, passes);
  const email = renderBundleEmail({
    orgName: await holderOrgName(db, bundle.org_id, org?.name ?? 'PassBook', brandId),
    bundleName: bundle.name,
    supportEmail: support.email,
    supportUrl: support.url,
    pageUrl: page,
    addAllUrl: passes.some((pass, i) => addable(pass) && appleOn[i])
      ? `${page}/passes.pkpasses`
      : null,
    badgeUrl: emailAssetUrl(base, EMAIL_BADGE.path),
    passes: passes.map((pass, i) => ({
      title: pass.displayTitle ?? pass.serial,
      detail: details[i] ?? null,
      addUrl: addable(pass) && appleOn[i] ? `${page}/${pass.id}/pass.pkpass` : null,
      wallets: (wallets[i] ?? []).map((provider) => {
        const badge = NATIVE_WALLET_BADGES[provider];
        // Same size rule as the pass email, scaled to a row: 30 px tall, proportional.
        return {
          label: badge.label,
          url: `${base}${bundleWalletHref(bundleToken, pass.id, provider)}`,
          badge: {
            url: emailAssetUrl(base, badge.emailPath),
            width: Math.round((badge.width * 30) / badge.height),
            height: 30,
          },
        };
      }),
      ...(addable(pass) && !appleOn[i] ? { off: true } : {}),
    })),
    iconUrl,
    senderName: platform['email.senderName'],
    fromName: brandId
      ? (orgFromName(ctx, brand.name, platform['email.senderName']) ?? PLATFORM_NAME)
      : orgFromName(ctx, settings['email.fromName'], platform['email.senderName']),
    mode: bundle.mode,
    buddyBase: settings['email.buddy'] ? base : null,
    brand: emailBrandOf(ctx.env, brand),
  });
  if (bundle.mode === 'test') {
    if (!(await stillCurrent())) return;
    await captureEmail(ctx, {
      row,
      lease,
      orgId: bundle.org_id,
      eventPassId: first.id,
      bundleId,
      to,
      email,
    });
    return;
  }
  const target = {
    orgId: bundle.org_id,
    passId: first.id,
    mode: bundle.mode,
    templateId: null,
    identityId: null,
    bundleId,
  };
  if (!(await stillCurrent())) return;
  if (!intent.actor)
    ctx.log.info('delivery.legacy_intent', { code: 'DELIVERY_LEGACY_INTENT', outboxId: row.id });
  const attempt = await beginProviderAttempt(ctx, {
    id: row.id,
    lease,
    orgId: bundle.org_id,
    mode: bundle.mode,
    passId: first.id,
    output: {
      actor: intent.actor ?? { kind: 'system' },
      checks: [rowIs('passes', first.id, { deleted_at: null }), ...bundleChecks(snapshot)],
    },
    now: ctx.clock.now(),
  });
  if (attempt !== 'started') {
    await finishOutbox(
      db,
      row.id,
      lease,
      'cancelled',
      ctx.clock.now(),
      ATTEMPT_CANCEL_CODE[attempt],
    );
    return;
  }
  if (await isPreviewOnlyOrg(db, bundle.org_id)) {
    await finishOutbox(db, row.id, lease, 'cancelled', ctx.clock.now(), 'SANDBOX_PREVIEW_ONLY');
    return;
  }
  let messageId: string;
  let suppressed: true | undefined;
  try {
    ({ messageId, suppressed } = await depsOf(ctx.env).mailer.send({
      to,
      subject: email.subject,
      html: email.html,
      text: email.text,
      fromName: email.fromName ?? platform['email.senderName'],
      orgId: bundle.org_id,
      ...(replyTo ? { replyTo } : {}),
    }));
  } catch {
    await uncertainEmail(ctx, claimed, target);
    return;
  }
  if (suppressed) {
    await finishOutbox(db, row.id, lease, 'cancelled', ctx.clock.now(), 'RECIPIENT_SUPPRESSED');
    return;
  }
  await finishSent(ctx, row, lease, messageId);
  await recordEmailOutcome(ctx, row, target, 'ok');
}
