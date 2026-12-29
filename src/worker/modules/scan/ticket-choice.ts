import { z } from 'zod';
import type { TagRead } from '../../../shared/contracts/nfc-tags.ts';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import { decryptSecretText, encryptSecret, loadKekRing } from '../../platform/crypto.ts';
import { fromBase64Url, sha256Hex, toBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { canonicalJson } from '../templates/package/hash.ts';
import type { ScanActor } from './actor.ts';
import { visibleSource } from './card-semantics.ts';
import type { TagFound } from './evaluate-tag.ts';
import type { Found } from './resolve.ts';

type Read = Extract<TagFound, { stop: null }>;
export type Ticket = { passId: string; seat: string; actionId: string; eventId: string };
type Offer = { tickets: Ticket[]; read: Read };

const LIFETIME = 30_000;
const ticket = z.strictObject({
  passId: z.string(),
  seat: z.string(),
  actionId: z.string(),
  eventId: z.string(),
  expiresAt: z.number().int(),
  revision: z.string(),
  sun: z
    .strictObject({
      ref: z.string(),
      hint: z.string(),
      keysetId: z.string(),
      slug: z.string(),
      keyVersion: z.number().int(),
      ctr: z.number().int(),
      uidFixed: z.boolean().optional(),
      active: z.literal(true),
    })
    .nullable(),
});
export type TicketProof = z.infer<typeof ticket>;

export function seatOf(found: Found, actor: ScanActor): string | null {
  const seat = found.pass.personalization.seat;
  if (
    typeof seat !== 'string' ||
    !seat.trim() ||
    seat.length > 40 ||
    /[\p{Cc}\p{Cf}]/u.test(seat) ||
    !visibleSource(found, actor, 'seat')
  )
    return null;
  return seat.trim();
}

function aad(actor: ScanActor, tag: TagRead) {
  return canonicalJson([
    'scan-ticket.v1',
    actor.orgId,
    actor.mode,
    actor.actorKey,
    actor.role,
    actor.staff?.id ?? null,
    actor.scanningSession?.id ?? null,
    actor.scannerCsrfProof ?? null,
    actor.tenantAuthority?.sessionCsrfProof ?? null,
    tag,
  ]);
}

/** Bind the whole ranked set and the authority's revision, including prior uses. */
export const ticketRevision = (offer: Offer) =>
  sha256Hex(
    JSON.stringify([
      offer.read.tag.id,
      offer.read.tag.binding.id,
      offer.read.tag.binding.revision,
      offer.tickets,
    ]),
  );

export async function offerTickets(
  ctx: ServiceContext,
  actor: ScanActor,
  tag: TagRead,
  offer: Offer,
): Promise<ScanOutcome['tickets']> {
  const { tickets, read } = offer;
  if (
    tickets.length > 32 ||
    read.sun?.followUp ||
    new Set(tickets.map((t) => t.seat.toLowerCase())).size !== tickets.length ||
    new Set(tickets.map((t) => t.eventId)).size !== 1
  )
    return undefined;
  const expiresAt = ctx.clock.now() + LIFETIME;
  const revision = await ticketRevision(offer);
  const ring = await loadKekRing(ctx.env);
  const binding = aad(actor, tag);
  const sun = read.sun
    ? { ...read.sun, ref: read.tag.ref, hint: read.tag.hint, active: true }
    : null;
  return Promise.all(
    tickets.map(async (item) => {
      const payload = JSON.stringify({ ...item, expiresAt, revision, sun });
      const sealed = await encryptSecret(ring, payload, binding);
      const ticketProof = [
        sealed.kekVersion,
        toBase64Url(sealed.iv),
        toBase64Url(sealed.wrappedDek),
        toBase64Url(sealed.ciphertext),
      ].join('.');
      return { seat: item.seat, actionId: item.actionId, ticketProof };
    }),
  );
}

/** The authenticated snapshot carries the verified SUN evidence. The action still checks freshness. */
export async function openTicket(
  ctx: ServiceContext,
  actor: ScanActor,
  tag: TagRead,
  proof: string,
): Promise<TicketProof | null> {
  if (actor.mode !== 'test') return null;
  const match = /^([1-9]\d*)\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{80})\.([A-Za-z0-9_-]+)$/.exec(
    proof,
  );
  if (!match?.[1] || !match[2] || !match[3] || !match[4]) return null;
  const ring = await loadKekRing(ctx.env);
  try {
    const envelope = {
      kekVersion: Number(match[1]),
      iv: fromBase64Url(match[2]),
      wrappedDek: fromBase64Url(match[3]),
      ciphertext: fromBase64Url(match[4]),
    };
    if (toBase64Url(envelope.ciphertext) !== match[4]) return null;
    const raw = await decryptSecretText(ring, envelope, aad(actor, tag));
    const value = ticket.parse(JSON.parse(raw));
    return value.expiresAt > ctx.clock.now() ? value : null;
  } catch {
    ctx.log.info('scan.ticket_refused', { orgId: actor.orgId, code: 'SCAN_TICKET_INVALID' });
    return null;
  }
}
