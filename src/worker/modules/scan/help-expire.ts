import { SCAN_HELP_RERING_MS } from '../../../shared/contracts/scan-help.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { ringHelp } from './help-raise-errors.ts';
import { pushHelp } from './push.ts';
import { type HelpRow, helpById, lapsedHelp, unclaimedHelp } from './repo-help.ts';
import { transitionHelp } from './repo-help-transition.ts';

const SWEEP_LIMIT = 200;

/** Whether a row's time has run out: its request window, or the grant an approval issued. */
export const helpLapsed = (row: HelpRow, now: number): boolean =>
  row.state === 'approved'
    ? row.grant_expires_at !== null && row.grant_expires_at <= now
    : (row.state === 'open' || row.state === 'claimed') && row.expires_at <= now;

/** Expire a lapsed row; the row as it is after, so a read never shows a request that has run out as live. */
export async function expireIfLapsed(ctx: ServiceContext, row: HelpRow): Promise<HelpRow> {
  const now = ctx.clock.now();
  if (!helpLapsed(row, now)) return row;
  const at = { orgId: row.org_id, mode: row.mode, id: row.id, version: row.version, now: null };
  const done =
    row.state === 'approved'
      ? await transitionHelp(ctx.env.DB, { ...at, from: ['approved'] }, { state: 'expired' })
      : await transitionHelp(
          ctx.env.DB,
          { ...at, from: ['open', 'claimed'] },
          { state: 'expired', resolved_by: 'auto', decided_at: null },
        );
  if (done) {
    ctx.log.info('scan.help.expired', { orgId: row.org_id, code: row.state });
    await ringHelp(
      ctx,
      { orgId: row.org_id, mode: row.mode },
      { scannerId: row.requester_scanner_id },
      {
        id: row.id,
        state: 'expired',
      },
    );
  }
  return (await helpById(ctx.env.DB, row.org_id, row.mode, row.id)) ?? row;
}

const ringAt = (row: HelpRow) => ({
  orgId: row.org_id,
  mode: row.mode,
  sessionId: row.session_id,
  scannerId: row.requester_scanner_id,
});

/**
 * The minute sweep: expire what lapsed, and re-ring unclaimed requests, at 45 s (the level turns
 * 'escalated') and once more near 90 s. A minute tick can only land the second ring in its window.
 */
export async function sweepHelp(ctx: ServiceContext): Promise<void> {
  const now = ctx.clock.now();
  for (const row of await lapsedHelp(ctx.env.DB, now, SWEEP_LIMIT)) await expireIfLapsed(ctx, row);
  const [first, second] = SCAN_HELP_RERING_MS;
  for (const row of await unclaimedHelp(ctx.env.DB, now - first, SWEEP_LIMIT, now)) {
    const age = now - row.raised_at;
    const to = { orgId: row.org_id, mode: row.mode };
    const help = { id: row.id, expiresAt: row.expires_at, level: 'escalated' };
    if (row.level === 'normal') {
      const at = { ...to, id: row.id, from: ['open'] as const, version: row.version, now };
      if (await transitionHelp(ctx.env.DB, at, { level: 'escalated', escalated_at: now })) {
        await ringHelp(ctx, to, { sessionId: row.session_id }, help);
        await pushHelp(ctx, ringAt(row), row.id);
      }
    } else if (age >= second && age < second + 60_000) {
      await ringHelp(ctx, to, { sessionId: row.session_id }, help);
      await pushHelp(ctx, ringAt(row), row.id);
    }
  }
}
