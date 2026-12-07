import type { Mode } from '../../../shared/contracts/common.ts';
import { KioskDeviceSettingsSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { strictEmail } from '../../../shared/email.ts';
import { kioskHostEmail } from '../../email/kiosk-host.ts';
import type { JobOf } from '../../jobs/types.ts';
import { bump } from '../../platform/counters.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { getScanner, type ScannerRow } from '../scan/repo-device.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { orgNameOf } from '../scan/repo-pin-only.ts';
import { getVersion } from '../templates/repo.ts';
import { claimHostNotice } from './host-caps.ts';
import { firstNameOf, lastNameOf } from './lookup-keys.ts';
import { hostById, orgIsActive } from './repo-hosts.ts';
import { type KioskPassRow, passRowById } from './repo-lookup.ts';

/** Ids only: the address and the names are read again where they are used. */
export interface HostNoticeIds {
  orgId: string;
  mode: Mode;
  passId: string;
  scannerId: string;
  /** The chosen `scan_hosts` row (walk-in); absent for a guest code, which uses the pass's `hostEmail`. */
  hostId?: string;
}

interface Recipient {
  address: string;
  /** The host's display name, from a `scan_hosts` row only. */
  name: string | null;
  scanner: ScannerRow;
  pass: KioskPassRow;
}

const sameScope = (x: { orgId: string; mode: Mode }, ids: HostNoticeIds) =>
  x.orgId === ids.orgId && x.mode === ids.mode;

/** Who is mailed for this arrival, or null: notify off, inactive, another org, or no address. */
async function recipientOf(ctx: ServiceContext, ids: HostNoticeIds): Promise<Recipient | null> {
  const db = ctx.env.DB;
  const scanner = await getScanner(db, ids.scannerId);
  if (!scanner || !sameScope(scanner, ids) || scanner.revokedAt !== null) return null;
  const pass = (await passRowById(db, ids.orgId, ids.passId)).find((p) => p.mode === ids.mode);
  if (pass?.status !== 'active') return null;
  if (!(await orgIsActive(db, ids.orgId))) return null;
  if (ids.hostId) {
    const host = await hostById(db, ids.orgId, ids.hostId);
    if (!host || !sameScope(host, ids) || !host.active || !host.notify) return null;
    let on = false;
    try {
      on =
        KioskDeviceSettingsSchema.safeParse(JSON.parse(scanner.settings).kiosk).data?.walkIn
          ?.emailHost === true;
    } catch {
      // A settings blob that is not JSON leaves the notice off.
    }
    const address = strictEmail(host.email);
    return on && address ? { address, name: host.displayName, scanner, pass } : null;
  }
  const version = await getVersion(db, pass.templateId, pass.templateVersion);
  const field = version?.manifest.scan?.roles?.hostEmail;
  const raw = field ? pass.personalization?.[field] : null;
  const address = strictEmail(raw);
  return address ? { address, name: null, scanner, pass } : null;
}

export const ENQUEUE_MS = 300;

const firstWord = (name: string) => name.trim().split(/\s+/)[0]?.slice(0, 24) ?? '';

/**
 * Queues the arrival mail to the guest's host. Null: nobody to tell. False: capped or not queued;
 * the check-in stands either way. `hostName` is the display first name, for a chosen host only.
 */
export async function notifyHost(
  ctx: ServiceContext,
  ids: HostNoticeIds,
): Promise<{ notified: boolean; hostName?: string } | null> {
  // Test passes are free and take any address, and a developer org sends no real mail: neither mails a host.
  if (ids.mode !== 'live' || (await isPreviewOnlyOrg(ctx.env.DB, ids.orgId)))
    return { notified: false };
  const to = await recipientOf(ctx, ids);
  if (!to) return null;
  const hostName = to.name ? firstWord(to.name) : '';
  const answer = (notified: boolean) => ({ notified, ...(hostName ? { hostName } : {}) });
  if (
    !(await claimHostNotice(ctx, {
      orgId: ids.orgId,
      passId: ids.passId,
      address: to.address,
    }))
  )
    return answer(false);
  try {
    // The guest waits on this answer: a slow queue reads as not notified, the check-in stands.
    const queued = ctx.env.JOBS.send({ kind: 'kiosk.host_notice', ...ids, at: ctx.clock.now() });
    queued.catch(() =>
      ctx.log.error('kiosk.host_notice.enqueue_failed', {
        orgId: ids.orgId,
        code: 'KIOSK_HOST_NOTICE_ENQUEUE',
      }),
    );
    const won = await Promise.race([
      queued.then(() => true),
      (
        ctx.clock.sleep?.(ENQUEUE_MS) ?? new Promise<void>((done) => setTimeout(done, ENQUEUE_MS))
      ).then(() => false),
    ]);
    return answer(won);
  } catch {
    ctx.log.error('kiosk.host_notice.enqueue_failed', {
      orgId: ids.orgId,
      code: 'KIOSK_HOST_NOTICE_ENQUEUE',
    });
    return answer(false);
  }
}

const lastInitial = (name: string | null) => (name ? `${[...name.trim()][0]?.toUpperCase()}.` : '');

/** Sends the mail on the shared shell. Reads everything again; a preview-only org gets none. */
export async function handleKioskHostNotice(
  job: JobOf<'kiosk.host_notice'>,
  ctx: ServiceContext,
): Promise<void> {
  const { kind: _kind, at, ...ids } = job;
  if (ids.mode !== 'live' || (await isPreviewOnlyOrg(ctx.env.DB, ids.orgId))) return;
  const to = await recipientOf(ctx, ids);
  const org = to && (await orgNameOf(ctx.env.DB, ids.orgId));
  if (!to || !org) return;
  const guest = [
    (firstNameOf(to.pass.personalization) ?? 'A guest').replace(/\s+/g, ' ').slice(0, 24).trim() ||
      'A guest',
    lastInitial(lastNameOf(to.pass.personalization)),
  ]
    .filter(Boolean)
    .join(' ');
  const mail = kioskHostEmail(baseUrl(ctx.env), org.name, {
    guest,
    place: to.scanner.name,
    at,
    zone: to.scanner.timeZone || (await readOrgTimeZone(ctx.env.DB, ids.orgId)),
    // No org 12/24 h setting exists yet; the US 12 h clock stands until one does.
    clock24: false,
  });
  // Once per notice: a queue retry after the mail went out finds the claim and stops. The job's `at` is the window.
  const sentKey = `kiosk:hostnotice:sent:${ids.passId}`;
  if ((await bump(ctx.env.DB, sentKey, at)) > 1) return;
  try {
    await createEmailBindingMailer(ctx.env).send({ to: to.address, ...mail });
    ctx.log.info('kiosk.host_notice.sent', { orgId: ids.orgId, code: 'KIOSK_HOST_NOTICE' });
  } catch (error) {
    // Provider errors can carry the message, so none is logged; the queue retries.
    ctx.log.error('kiosk.host_notice.failed', { orgId: ids.orgId, code: 'KIOSK_HOST_NOTICE_SEND' });
    await bump(ctx.env.DB, sentKey, at, -1);
    throw error;
  }
}
