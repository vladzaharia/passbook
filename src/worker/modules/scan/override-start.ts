import type { z } from 'zod';
import {
  BADGE_LIMITS,
  type OverrideChallengeSchema,
  type OverrideStartSchema,
  type OverrideSummarySchema,
} from '../../../shared/contracts/scan-badges.ts';
import { bump } from '../../platform/counters.ts';
import { RateLimitedError } from '../../platform/errors.ts';
import { sha256Hex } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { readBadgePolicy } from '../settings/badge-settings.ts';
import type { ScanActor } from './actor.ts';
import { deriveHelpFacts, type HelpFacts } from './help-raise-facts.ts';
import { overrideNotAccepted } from './override-errors.ts';
import { startProfileOverride } from './profile-override-start.ts';
import { holderNameOf, insertOverride } from './repo-override.ts';
import { refuseKiosk } from './staff-badge-refusals.ts';

export type OverrideSummary = z.infer<typeof OverrideSummarySchema>;
export type OverrideChallenge = z.infer<typeof OverrideChallengeSchema>;
export type OverrideStart = z.infer<typeof OverrideStartSchema>;

export { overrideNotAccepted } from './override-errors.ts';

const firstName = (name: string): string => name.trim().split(/\s+/)[0] ?? name;
const lastInitial = (name: string): string => {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? ` ${(parts[parts.length - 1] ?? '').charAt(0)}.` : '';
};

/** First name and last initial: how a person is named to someone else. */
export const maskedName = (name: string): string => `${firstName(name)}${lastInitial(name)}`;

/** Counts one use of a per-device window; past the cap it throws a rate-limit refusal. */
export async function limitPerDevice(
  ctx: ServiceContext,
  kind: 'override-start' | 'badge-read',
  scannerId: string,
  cap: number,
): Promise<void> {
  const now = ctx.clock.now();
  const window = BADGE_LIMITS.readsWindowMs;
  const start = now - (now % window);
  const used = await bump(ctx.env.DB, `${kind}:${scannerId}`, start);
  if (used > cap) throw new RateLimitedError(Math.max(1, Math.ceil((start + window - now) / 1000)));
}

/** What the Manager is shown, built from the facts the server re-derived and nothing the device named. */
export async function summaryOf(
  ctx: ServiceContext,
  actor: ScanActor,
  facts: HelpFacts,
): Promise<OverrideSummary> {
  const holder = facts.passId
    ? await holderNameOf(ctx.env.DB, actor.orgId, actor.mode, facts.passId)
    : null;
  return {
    action: facts.actionKind ?? facts.reasonCode ?? 'approval',
    amount: facts.amount,
    max: facts.max,
    reason: facts.reasonCode,
    holder: holder ? maskedName(holder) : null,
    device: actor.name,
  };
}

/** The hash the grant is bound to: the action's request hash and every field of the summary. */
export const summaryHashOf = (
  kind: 'act' | 'undo',
  requestHash: string,
  s: OverrideSummary,
): Promise<string> =>
  sha256Hex(
    JSON.stringify([kind, requestHash, s.action, s.amount, s.max, s.reason, s.holder, s.device]),
  );

/** What the resolved action is bound to: pass, resolved action and value. `auto` is never hashed as typed. */
export const bindingHashOf = (b: {
  kind: 'act' | 'undo';
  passId: string | null;
  actionId: string | null;
  amount: number | null;
}): Promise<string> => sha256Hex(JSON.stringify([b.kind, b.passId, b.actionId, b.amount]));

/** The Manager's own line: what, how much and where. No holder, code or PIN. */
const receiptOf = (s: OverrideSummary): string =>
  `${s.action.replaceAll('_', ' ')}${s.amount === null ? '' : ` ${s.amount}`} on ${s.device}`;

/**
 * `POST /scan/approvals/override`: the requester's device names the act or undo; the server re-derives
 * what it asks, renders the summary and opens an override bound to that summary and this device.
 */
export async function startOverride(
  ctx: ServiceContext,
  actor: ScanActor,
  input: OverrideStart,
): Promise<OverrideChallenge> {
  refuseKiosk(actor.scanner);
  const scanner = actor.scanner;
  if (actor.principal !== 'scanner' || actor.terminal || !scanner || !actor.staff)
    throw overrideNotAccepted();
  const { policy } = await readBadgePolicy(ctx, actor.orgId);
  if (!policy.enabled) throw overrideNotAccepted();
  await limitPerDevice(ctx, 'override-start', scanner.id, BADGE_LIMITS.readsPerDevice);
  if (input.kind === 'profile') return startProfileOverride(ctx, actor, input.request);
  const facts = await deriveHelpFacts(
    ctx,
    actor,
    input.kind === 'act'
      ? {
          kind: 'approval',
          topic: 'act',
          act: input.request,
          idempotencyKey: input.request.idempotencyKey,
        }
      : {
          kind: 'approval',
          topic: 'undo',
          undo: { scanId: input.scanId },
          idempotencyKey: input.request.idempotencyKey,
        },
  );
  if (!facts.requestHash) throw overrideNotAccepted();
  const summary = await summaryOf(ctx, actor, facts);
  const now = ctx.clock.now();
  const id = ctx.ids.token();
  await insertOverride(ctx.env.DB, {
    id,
    orgId: actor.orgId,
    mode: actor.mode,
    scannerId: scanner.id,
    requesterStaffId: actor.staff.id,
    kind: input.kind,
    requestHash: facts.requestHash,
    summaryHash: await summaryHashOf(input.kind, facts.requestHash, summary),
    bindingHash: await bindingHashOf({
      kind: input.kind,
      passId: facts.passId,
      actionId: input.kind === 'act' ? facts.actionId : null,
      amount: input.kind === 'act' ? facts.amount : null,
    }),
    receipt: receiptOf(summary),
    summary: JSON.stringify(summary),
    needs: facts.needs,
    now,
    ttlMs: BADGE_LIMITS.overrideChallengeMs,
  });
  return { challenge: id, summary, expiresAt: now + BADGE_LIMITS.overrideChallengeMs };
}
