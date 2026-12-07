import type { ScanOutcome } from '../../../shared/contracts/scan.ts';
import type { ResolvedScanAction } from '../../../shared/scan-defaults.ts';
import type { Grant } from '../../platform/authority.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { heldOutcome } from './act-held.ts';
import type { HeldHolder } from './act-held-holder.ts';
import type { Planned } from './act-value-plan.ts';
import type { ScanActor } from './guard.ts';
import type { Found } from './resolve.ts';

/** The scan closed as the heads-up of the gate it lost: the answer names who holds it. */
export async function valueHeldAnswer(
  i: {
    ctx: ServiceContext;
    actor: ScanActor;
    found: Found;
    action: ResolvedScanAction;
    scanId: string;
  },
  p: Planned,
  r: { writes: D1Result[]; after: D1Result[] },
  g: Grant,
): Promise<ScanOutcome> {
  const read = await p.counts.read(r.after.slice(0, p.counts.stmts.length));
  const holder = r.writes[g.indexOf(p.statements.holder)]?.results?.[0] as HeldHolder | undefined;
  return heldOutcome({
    ...i,
    reason: p.statements.lost,
    holder,
    read,
    display: null,
    now: i.ctx.clock.now(),
  });
}
