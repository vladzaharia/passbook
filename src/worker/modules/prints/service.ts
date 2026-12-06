import { resolvePaper } from '../../../passkit/template/paper.ts';
import type { MintedPrint, PassPrint, PrintVoidCause } from '../../../shared/contracts/prints.ts';
import { featureNotIncluded } from '../../../shared/copy/entitlements.ts';
import { bump } from '../../platform/counters.ts';
import {
  ConflictError,
  FeatureNotIncludedError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { existingChannels } from '../channels/door.ts';
import { passChannels } from '../channels/service.ts';
import { recordPassEvents } from '../events/record.ts';
import { guardLinkedOutlet } from '../passes/linked-delivery.ts';
import type { Pass } from '../passes/repo-map.ts';
import { planPrintQuad, quadCodesOfPrints, withQuadRetry } from '../quad-codes/service.ts';
import { type Rotation, rotateIfClaimed, rotateIfDelivered } from './claim-rotate.ts';
import {
  currentPrintKeyVersion,
  printCodeGlobalRef,
  printCodeOf,
  printCodeRef,
  printKeyVersionLive,
  printRosterHash,
} from './codes.ts';
import { paperTicket } from './paper.ts';
import { paperHash } from './paper-hash.ts';
import { dropPrintPdfs } from './pdf-drop.ts';
import * as repo from './repo.ts';
import { linkWriter, type PrintWriter, writeMint, writeRefresh, writeVoid } from './repo-write.ts';

const HOUR = 3_600_000;
const PRINT_UNAVAILABLE = 'Printing is not available for this ticket.';
/** Print changes a holder may make per pass per hour (mint, reprint and void count alike). */
export const HOLDER_PRINTS_PER_HOUR = 3;
/** The same window for staff and keys, who print in bulk at an event. */
export const ADMIN_PRINTS_PER_HOUR = 30;

export interface PrintCaller {
  writer: PrintWriter;
  limit: number;
  /** Staff and keys only: a holder's link cannot rotate a credential. */
  rotation?: Rotation;
}

const quadCodeOfPrint = async (
  ctx: ServiceContext,
  pass: Pass,
  id: string,
  codeKeyVersion: number,
): Promise<string | null> =>
  (await quadCodesOfPrints(ctx, pass, [{ id, codeKeyVersion }])).get(id) ?? null;

const codeOf = async (ctx: ServiceContext, pass: Pass, print: PassPrint): Promise<string> => {
  const facts = await repo.codeFactsOf(ctx.env.DB, pass.orgId, print.id, pass.id);
  return printCodeOf(ctx.env, {
    id: print.id,
    passId: facts.passId,
    orgId: pass.orgId,
    mode: pass.mode,
    keyVersion: facts.keyVersion,
  });
};

/** Spends one change of the hour's allowance; the increment is the check, so concurrent calls cannot overshoot. */
async function spend(ctx: ServiceContext, pass: Pass, caller: PrintCaller): Promise<void> {
  const now = ctx.clock.now();
  const window = now - (now % HOUR);
  // Holder and staff spend separate allowances: a forwarded link cannot use up the staff's.
  const key = `prints:${caller.writer.by === 'holder' ? 'holder' : 'staff'}:${pass.id}`;
  if ((await bump(ctx.env.DB, key, window)) > caller.limit)
    throw new RateLimitedError(Math.ceil((window + HOUR - now) / 1000));
}

/** A holder's link may not end a print that staff issued; the organizer replaces it. */
async function assertHolderMayChange(caller: PrintCaller, print: repo.StoredPrint): Promise<void> {
  if (caller.writer.by !== 'holder') return;
  if (print.createdBy !== 'holder')
    throw new ForbiddenError('Ask the organizer to replace it.', 'PRINT_STAFF_ISSUED');
}

/**
 * Mints a print. With `replace` an active print is voided as `replaced` first (a reprint); without it an
 * active print is returned as it is (the holder's first use). Needs the paper channel on for the pass.
 */
export async function mintPrint(
  ctx: ServiceContext,
  caller: PrintCaller,
  passIn: Pass,
  replaceRequested: boolean,
): Promise<MintedPrint> {
  let pass = passIn;
  let writer = caller.writer;
  if (pass.status !== 'active' || pass.removedAt !== null)
    throw new ConflictError('Only an active pass can be printed.', 'PASS_NOT_ACTIVE');
  // A linked staff badge is never printed: a claim code would hand out its file past the link's one use.
  await guardLinkedOutlet(
    ctx,
    pass,
    'refuse',
    () => new ConflictError('Printing is off for this ticket.', 'PRINTING_OFF'),
  );
  // The plan is set aside for what is already printed: a holder's first use returns the ticket they have.
  if (!(await existingChannels(ctx, pass)).paper.on)
    throw new ConflictError('Printing is off for this ticket.', 'PRINTING_OFF');
  const existing = await repo.activePrint(ctx.env.DB, pass.orgId, pass.id);
  // A print whose key version left env cannot show or verify its code: opening it again reprints it under the current version.
  const replace =
    replaceRequested ||
    (existing !== null && !printKeyVersionLive(ctx.env, existing.codeKeyVersion));
  if (existing && !replace) {
    // The holder or staff opens the print again: it is drawn from the pass as it is now.
    await refreshActivePrint(ctx, caller.writer, pass);
    return {
      ...repo.publicPrint(existing),
      stale: false,
      code: await codeOf(ctx, pass, existing),
      quadCode: await quadCodeOfPrint(ctx, pass, existing.id, existing.codeKeyVersion),
    };
  }
  if (replace && existing) await assertHolderMayChange(caller, existing);
  // A new print needs the plan; the holder is not told to ask PassBook.
  if ((await passChannels(ctx, pass)).effective.paper.reason === 'not_included')
    throw new FeatureNotIncludedError(
      'print',
      caller.writer.by === 'holder' ? PRINT_UNAVAILABLE : featureNotIncluded('print'),
    );
  await spend(ctx, pass, caller);
  // A claimed print has a copy on a phone: rotate the credential before the new print exists, since the rotation voids the active one.
  const rotated = replace && existing ? await rotateIfClaimed(ctx, pass, caller.rotation) : null;
  if (rotated) {
    pass = rotated;
    // The old link died with the rotation; the holder's change goes on under the new one.
    if (writer.by === 'holder') writer = linkWriter(rotated);
  }
  const id = ctx.ids.id();
  const generation = await repo.nextGeneration(ctx.env.DB, pass.orgId, pass.id);
  const keyVersion = currentPrintKeyVersion(ctx.env);
  // A floor above the current version would mint a print that is retired on arrival.
  if (!printKeyVersionLive(ctx.env, keyVersion))
    throw new ConflictError('Print codes are unavailable.', 'PRINT_CODE_UNAVAILABLE');
  const code = await printCodeOf(ctx.env, {
    id,
    passId: pass.id,
    orgId: pass.orgId,
    mode: pass.mode,
    keyVersion,
  });
  const codeHash = await printCodeRef(ctx.env, pass.orgId, pass.mode, code, keyVersion);
  const globalRef = await printCodeGlobalRef(ctx.env, code, keyVersion);
  if (!codeHash || !globalRef)
    throw new ConflictError('Print codes are unavailable.', 'PRINT_CODE_UNAVAILABLE');
  const ticket = await paperTicket(ctx, pass, writer.by === 'holder' ? 'holder' : 'staff');
  const rosterHash = await printRosterHash(code);
  const drawn = ticket ? await paperHash(ticket) : null;
  const printRef = { id, passId: pass.id, orgId: pass.orgId, mode: pass.mode, keyVersion };
  const voided = await withQuadRetry(
    () => planPrintQuad(ctx, printRef),
    (quad) =>
      writeMint(
        ctx,
        writer,
        pass.id,
        {
          id,
          codeHash,
          globalRef,
          keyVersion,
          rosterHash,
          generation,
          passVersion: pass.version,
          templateId: pass.templateId,
          templateVersion: pass.templateVersion,
          paperHash: drawn,
          quad,
        },
        replace,
        existing?.id ?? null,
      ),
  );
  if (existing && voided > 0) await dropPrintPdfs(ctx, pass, existing.id);
  // A claim delivered between the first check and the mint: rotate now (the new print is voided with it).
  if (replace && (await rotateIfDelivered(ctx, pass, existing?.id, caller.rotation)))
    await dropPrintPdfs(ctx, pass, id);
  await recordPassEvents(ctx, [
    {
      orgId: pass.orgId,
      passId: pass.id,
      mode: pass.mode,
      kind: 'pass.printed',
      actor: null,
      data: { printId: id, generation, ...(voided > 0 ? { voided } : {}) },
    },
  ]);
  const print = await repo.printById(ctx.env.DB, pass.orgId, pass.id, id);
  if (!print) throw new ConflictError('The print was not saved.', 'PRINT_CONFLICT');
  return {
    ...repo.publicPrint(print),
    code,
    quadCode: await quadCodeOfPrint(ctx, pass, id, keyVersion),
  };
}

/** Voids the named print, or the active one when no id is given. */
export async function voidPrint(
  ctx: ServiceContext,
  caller: PrintCaller,
  pass: Pass,
  cause: PrintVoidCause,
  printId?: string,
): Promise<PassPrint> {
  const target = printId
    ? await repo.printById(ctx.env.DB, pass.orgId, pass.id, printId)
    : await repo.activePrint(ctx.env.DB, pass.orgId, pass.id);
  if (!target) throw new NotFoundError('Print not found.', 'PRINT_NOT_FOUND');
  if (target.status !== 'active')
    throw new ConflictError('This print is already voided.', 'PRINT_NOT_ACTIVE');
  await assertHolderMayChange(caller, target);
  await spend(ctx, pass, caller);
  // A claimed print has a copy on a phone: the rotation ends it and voids the print with it.
  if (await rotateIfClaimed(ctx, pass, caller.rotation)) await dropPrintPdfs(ctx, pass, target.id);
  else {
    await writeVoid(ctx, caller.writer, pass.id, cause, target.id);
    await rotateIfDelivered(ctx, pass, target.id, caller.rotation);
    await dropPrintPdfs(ctx, pass, target.id);
  }
  const after = (await repo.printById(ctx.env.DB, pass.orgId, pass.id, target.id)) ?? target;
  return repo.publicPrint(after);
}

/** The pass's prints, newest first; the active one is stale when the pass now draws something else. */
export async function listPassPrints(
  ctx: ServiceContext,
  pass: Pass,
): Promise<{ prints: PassPrint[]; size?: string }> {
  const prints = await repo.listPrints(ctx.env.DB, pass.orgId, pass.id);
  const active = prints.find((p) => p.status === 'active');
  if (!active) {
    const manifest = await repo.manifestOf(ctx.env.DB, pass.templateId, pass.templateVersion);
    return { prints, size: resolvePaper(manifest?.paper).size };
  }
  // A ticket that cannot be drawn (the template version is gone) is not stale: the list never fails for it.
  const ticket = await paperTicket(ctx, pass, 'staff').catch((error: unknown) => {
    ctx.log.error('prints.stale_unresolved', {
      code: 'PRINT_STALE_UNRESOLVED',
      error: error instanceof Error ? error.name : 'unknown',
    });
    return null;
  });
  if (!ticket) return { prints };
  const size = ticket.design.size;
  const listed = await repo.listPrints(ctx.env.DB, pass.orgId, pass.id, await paperHash(ticket));
  return { prints: listed.map((p) => (p.status === 'active' ? { ...p, size } : p)), size };
}

/**
 * The active print was drawn again (the page's Print, a PDF, a bulk render): it now matches the pass as it
 * is. Returns the print, or null when there is none or the pass cannot be drawn.
 */
export async function refreshActivePrint(
  ctx: ServiceContext,
  writer: PrintWriter,
  pass: Pass,
): Promise<PassPrint | null> {
  const ticket = await paperTicket(ctx, pass, writer.by === 'holder' ? 'holder' : 'staff');
  const active = await repo.activePrint(ctx.env.DB, pass.orgId, pass.id);
  if (!ticket || !active) return null;
  const hash = await paperHash(ticket);
  await writeRefresh(ctx, writer, pass.id, active.id, pass.version, hash);
  const refreshed = await repo.activePrint(ctx.env.DB, pass.orgId, pass.id, hash);
  return refreshed ? repo.publicPrint(refreshed) : null;
}
