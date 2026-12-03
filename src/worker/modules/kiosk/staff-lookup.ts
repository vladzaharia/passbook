import type { z } from 'zod';
import type {
  KioskStaffLookupResultSchema,
  KioskStaffLookupSchema,
} from '../../../shared/contracts/scan-kiosk-api.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/guard.ts';
import { lookup as staffLookup } from '../scan/lookup.ts';
import { cancelAdmitOnAct, issueHandles } from './handles.ts';
import { MAX_ROWS, serialTail } from './lookup.ts';
import { requireSelfCheckIn } from './lookup-gate.ts';
import { firstNameOf, lastNameOf } from './lookup-keys.ts';
import { type KioskPassRow, passRowsByIds } from './repo-lookup.ts';

type Result = z.infer<typeof KioskStaffLookupResultSchema>;

function namesOf(pass: KioskPassRow, title: string): { firstName: string; lastInitial: string } {
  const words = title.trim().split(/\s+/);
  const first = firstNameOf(pass.personalization) ?? words[0] ?? 'Guest';
  const last =
    lastNameOf(pass.personalization) ?? (words.length > 1 ? words.at(-1) : null) ?? first;
  return {
    firstName: first.slice(0, 24),
    lastInitial: [...last][0]?.toUpperCase() ?? first.charAt(0).toUpperCase(),
  };
}

/** "Check someone in": the existing staff lookup under the PIN session, cut down to what a kiosk may show. */
export async function kioskStaffLookup(
  ctx: ServiceContext,
  actor: ScanActor,
  body: z.infer<typeof KioskStaffLookupSchema>,
): Promise<Result> {
  if (!actor.staff) throw new ForbiddenError('Sign in with a PIN first.', 'STAFF_SIGN_IN_REQUIRED');
  await requireSelfCheckIn(ctx, actor);
  await cancelAdmitOnAct(ctx, actor);
  const found = await staffLookup(ctx, actor, body.q);
  const active = found.items.filter((i) => i.status === 'active').slice(0, MAX_ROWS);
  const passes = await passRowsByIds(
    ctx.env.DB,
    actor.orgId,
    actor.mode,
    active.map((i) => i.passId),
  );
  const rows = active.flatMap((item) => {
    const pass = passes.find((p) => p.id === item.passId);
    return pass ? [{ pass, title: item.title }] : [];
  });
  const handles = await issueHandles(
    ctx,
    actor,
    rows.map((r) => ({ passId: r.pass.id, purpose: 'staff' as const })),
  );
  return {
    items: rows.map((r, i) => ({
      handle: handles[i] ?? '',
      ...namesOf(r.pass, r.title),
      serialTail: serialTail(r.pass.serial),
    })),
  };
}
