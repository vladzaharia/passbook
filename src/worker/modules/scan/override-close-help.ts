import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from './guard.ts';
import { ringHelp } from './help-raise-errors.ts';
import { openHelpForAction } from './repo-help.ts';
import { transitionHelp } from './repo-help-transition.ts';

/**
 * A spent in-person override closes the networked request for the same action: the work was done on
 * the device, so no one is left answering a request that no longer matters. Best effort, after the
 * commit; a miss leaves the request to run out.
 */
export async function closeHelpOnDevice(
  ctx: ServiceContext,
  actor: Pick<ScanActor, 'orgId' | 'mode'>,
  spend: { scannerId: string; requestHash: string },
): Promise<void> {
  try {
    const now = ctx.clock.now();
    for (const row of await openHelpForAction(ctx.env.DB, { ...actor, ...spend })) {
      const at = { orgId: row.org_id, mode: row.mode, id: row.id, version: row.version, now };
      if (row.state === 'approved') {
        await transitionHelp(ctx.env.DB, { ...at, from: ['approved'] }, { state: 'expired' });
        continue;
      }
      const done = await transitionHelp(
        ctx.env.DB,
        { ...at, from: ['open', 'claimed'] },
        { state: 'handled', resolved_by: 'requester', decided_at: now },
      );
      if (!done) continue;
      ctx.log.info('scan.help.handled', { orgId: actor.orgId, code: 'on_device' });
      const help = { id: row.id, expiresAt: row.expires_at, level: row.level };
      await ringHelp(ctx, actor, { sessionId: row.session_id }, help);
      await ringHelp(
        ctx,
        actor,
        { scannerId: row.requester_scanner_id },
        { id: row.id, state: 'handled' },
      );
    }
  } catch (error) {
    ctx.log.error('scan.help.close_failed', {
      orgId: actor.orgId,
      code: 'SCAN_HELP_CLOSE_FAILED',
      error,
    });
  }
}
