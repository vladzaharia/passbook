import { z } from 'zod';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import {
  LiveHelloQuerySchema,
  type ScanCustomerView,
} from '../../../shared/contracts/scan-customer.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { liveCodeCue } from './live-level2.ts';
import { customerRow } from './live-render.ts';
import { receiptOf } from './live-receipt.ts';
import type { LiveRingRow } from './live-ring.ts';
import { liveRowId } from './live.ts';

/** The level the device's own screen draws; an unreadable one is absent, so a scan is never refused over it. */
export const ActLevelQuerySchema = z.object({
  level: LiveHelloQuerySchema.shape.level.meta({
    type: 'integer',
    minimum: 1,
    maximum: 9,
    description: 'The customer view level the device screen draws; absent is 1.',
  }),
});

/**
 * The customer body for an act made by a staff device with a screen watching it, so the device can
 * draw its own outer screen from the answer. The capability is `hasScreens`, already on the scanner
 * row the guard read: unknown (a guard hit that read nothing) or false gives none, and no query is
 * added. It goes through `customerRow`, the render the live ring uses, so the words, hold and
 * LiveCode cue match what a screen on the socket draws. The pass counts as found (visible) when the
 * outcome names its template, as the contract says; a manual read never names the holder. The pass's own template words, chips and
 * stamp progress, and the session's words, ride the ring entry only; they are not read here.
 */
export async function outcomeCustomer(
  ctx: ServiceContext,
  actor: ScanActor,
  out: ScanOutcome,
  presented: boolean,
  level: number | undefined,
): Promise<ScanCustomerView | undefined> {
  const scanner = actor.scanner;
  if (
    !scanner ||
    out.replay ||
    actor.principal !== 'scanner' ||
    actor.terminal ||
    !isStaffDeviceRole(scanner.deviceRole) ||
    scanner.hasScreens !== true
  )
    return undefined;
  const at = ctx.clock.now();
  const card = out.card;
  const entry: LiveRingRow = {
    row: {
      id: out.scanId ? await liveRowId(out.scanId) : ctx.ids.token(16),
      at,
      scannerId: scanner.id,
      scannerName: actor.name,
      passId: card?.passId ?? null,
      holder: presented && card?.title ? card.title.slice(0, 40) : null,
      photoUrl: null,
      kind: out.kind,
      direction: out.checkIn?.direction ?? (out.kind === 'ok' ? 'in' : null),
      label: '',
      ...(out.kind === 'refused' || out.kind === 'heads_up' ? { reason: out.reason } : {}),
      presented,
    },
    scanId: out.scanId,
    templateId: null,
    gen: null,
    release: null,
    validUntil: card?.validUntil ?? null,
    sourceRole: actor.role,
    sourceStaff: null,
    refPrefixes: [],
    holderRoles: [],
    photoRoles: [],
    receipt: receiptOf(out, []),
    ...liveCodeCue(out.liveCode),
  };
  const audience = { actor, customer: {}, attachment: { level } };
  return customerRow(audience, entry, out.template !== null && presented)?.customer ?? undefined;
}
