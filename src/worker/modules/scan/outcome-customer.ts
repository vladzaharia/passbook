import { z } from 'zod';
import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import {
  LiveHelloQuerySchema,
  type ScanCustomerView,
} from '../../../shared/contracts/scan-customer.ts';
import { isStaffDeviceRole } from '../../../shared/scan-roles.ts';
import { readStoredCapabilities } from '../../../shared/stored-capabilities.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './actor.ts';
import { liveRowId } from './live.ts';
import { parseCustomer } from './live-customer-settings.ts';
import { foundWordsOf } from './live-found-words.ts';
import { liveCodeCue } from './live-level2.ts';
import { receiptOf } from './live-receipt.ts';
import { customerRow } from './live-render-customer.ts';
import type { LiveRingRow } from './live-ring.ts';
import type { Candidate } from './repo-lookup.ts';
import { observedScanningSession } from './scanning-workspace-observation.ts';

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
 * The customer body for an act made by a staff device whose own customer display is active and that
 * asked for a level, so the device can draw that display from the answer. The capability is the
 * device's `customerDisplay.active` report and the level its opt-in (`?level=`), both already read
 * with the session the guard observed: no level, no report, or a report that is not active gives none,
 * and no query is added. It goes through `customerRow`, the render the live ring uses, with the
 * session's customer settings, the device's words and the evaluated template's words, actions and
 * stamp counter, so the words, hold, reward, progress and LiveCode cue match what a screen on the
 * socket draws. The pass counts as found (visible) when the outcome names its template, as the
 * contract says; a manual read never names the holder.
 */
export async function outcomeCustomer(
  ctx: ServiceContext,
  actor: ScanActor,
  out: ScanOutcome,
  presented: boolean,
  level: number | undefined,
  evaluated?: Candidate | null,
): Promise<ScanCustomerView | undefined> {
  const scanner = actor.scanner;
  const observed = observedScanningSession(actor);
  if (
    level === undefined ||
    !scanner ||
    out.replay ||
    actor.principal !== 'scanner' ||
    actor.terminal ||
    !isStaffDeviceRole(scanner.deviceRole) ||
    readStoredCapabilities(observed?.device.capabilities ?? null)?.native?.customerDisplay
      .active !== true
  )
    return undefined;
  // The words belong to the pass the outcome names, as the live publish requires.
  const words =
    evaluated && out.card?.passId === evaluated.pass.id ? foundWordsOf(evaluated) : undefined;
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
    receipt: receiptOf(out, words?.actions ?? [], words?.stampsInput ?? null),
    ...(words?.verdict ? { verdict: words.verdict } : {}),
    ...liveCodeCue(out.liveCode),
  };
  const audience = {
    actor,
    customer: parseCustomer(ctx, actor.orgId, observed?.parent.settings),
    attachment: { level },
  };
  return customerRow(audience, entry, out.template !== null && presented)?.customer ?? undefined;
}
