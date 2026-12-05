import { grant } from '../../platform/authority.ts';
import { rawCheck, rowIs } from '../../platform/authority-checks.ts';
import { writePart } from '../../platform/authority-include.ts';
import { classifyD1Error, first } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type AppleCredential, devicePrincipal } from './repo-credential.ts';

/** How long after a delivery to the holder the pass may be personalized. */
export const PERSONALIZE_WINDOW_MS = 48 * 60 * 60 * 1000;

/** An emailed attachment may be opened days later; a re-download or the admin reset reopens the window. */
const EMAIL_PERSONALIZE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** The grant's refusal code, as in repo-personalize.ts. Here it is caught and logged, never sent. */
const STALE = 'CREDENTIAL_STALE';

/** A delivery of the file to the holder (download, email, claim) opens the window for this credential generation. */
export async function openPersonalizationWindow(
  ctx: ServiceContext,
  pass: AppleCredential,
  windowMs: number = PERSONALIZE_WINDOW_MS,
): Promise<void> {
  const g = grant(ctx, {
    purpose: 'org_mode.pass.personalize',
    principal: devicePrincipal(pass),
    target: pass.id,
    checks: [
      rowIs('passes', pass.id, { deleted_at: null }, 'lineage'),
      rawCheck(
        'lineage',
        "NOT EXISTS (SELECT 1 FROM pass_credential_transfers t WHERE t.pass_id = ? AND t.state = 'pending')",
        [pass.id],
      ),
    ],
    codes: { actor: STALE, org: STALE, lineage: STALE },
    tables: ['pass_personalization_windows'],
  });
  g.include(
    writePart(
      `INSERT INTO pass_personalization_windows (pass_id, credential_generation, closes_at)
       SELECT {pass}, ?, ? WHERE {grant}
       ON CONFLICT(pass_id) DO UPDATE SET credential_generation = excluded.credential_generation, closes_at = excluded.closes_at
         WHERE pass_personalization_windows.pass_id = {pass}`,
      [pass.credentialGeneration, ctx.clock.now() + windowMs],
    ),
  );
  try {
    await g.commit();
  } catch (error) {
    // Best effort: the delivery already succeeded. A refused grant means a stale credential: nothing to open.
    if (error instanceof AppError || classifyD1Error(error)?.kind === 'abort') {
      ctx.log.warn('apple.personalize_window_skipped', {
        code: 'PERSONALIZATION_WINDOW_SKIPPED',
        passId: pass.id,
        error,
      });
      return;
    }
    ctx.log.error('apple.personalize_window_failed', {
      code: 'PERSONALIZATION_WINDOW_FAILED',
      passId: pass.id,
      error,
    });
  }
}

export const openEmailPersonalizationWindow = (ctx: ServiceContext, pass: AppleCredential) =>
  openPersonalizationWindow(ctx, pass, EMAIL_PERSONALIZE_WINDOW_MS);

export async function personalizationWindowOpen(
  db: D1Database,
  pass: AppleCredential,
  now: number,
): Promise<boolean> {
  return (
    (await first(
      db,
      'SELECT 1 FROM pass_personalization_windows WHERE pass_id = ? AND credential_generation = ? AND closes_at > ?',
      [pass.id, pass.credentialGeneration, now],
    )) !== null
  );
}
