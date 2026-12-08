import type { Mode } from '../../../shared/contracts/common.ts';
import { quadText } from '../../../shared/quad-code.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { AppError, ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { scanCodeOf } from '../passes/stored-pass-json.ts';
import { printCodeOf } from '../prints/codes.ts';
import {
  currentQuadKeyVersion,
  QUAD_SALTS,
  type QuadSource,
  quadOf,
  quadRefOf,
  quadRefsOf,
} from './derive.ts';
import {
  codePassIds,
  livePrintQuadRows,
  liveQuadRow,
  type PassQuadPlan,
  type QuadPlan,
  staticQuadEligible,
  takenRefs,
  topGen,
} from './repo.ts';

/** Every salt of a generation names a code that is taken: the caller retries, a new generation clears it. */
export class QuadCodeExhaustedError extends ConflictError {
  constructor() {
    super('A code could not be made. Try again.', 'QUAD_CODE_EXHAUSTED');
  }
}

export interface QuadSpec {
  source: QuadSource;
  orgId: string;
  mode: Mode;
  passId: string;
  printId?: string;
  fullKey: string;
  gen: number;
  expiresAt?: number | null;
}

/** True when the batch lost the race for a code: the unique index on the reference refused it. */
export function isQuadCollision(error: unknown): boolean {
  const info = classifyD1Error(error);
  return info?.kind === 'unique' && info.detail.startsWith('pass_quad_codes');
}

/**
 * Commits a planned row's batch; when another mint took the code first, plans again (the taken reference now
 * shows, so another salt is chosen) and commits the whole batch once more.
 */
export async function withQuadRetry<T>(
  plan: () => Promise<QuadPlan>,
  commit: (plan: QuadPlan) => Promise<T>,
): Promise<T> {
  const first = await plan();
  try {
    return await commit(first);
  } catch (error) {
    if (!isQuadCollision(error)) throw error;
    return commit(await plan());
  }
}

/**
 * Picks the first salt whose code is free in the org and mode and returns the row to insert. Retired rows keep
 * their references, so a code is never handed out twice. Async work belongs here, before the grant is built.
 */
export async function planQuad(ctx: ServiceContext, spec: QuadSpec): Promise<QuadPlan> {
  const keyVersion = currentQuadKeyVersion(ctx.env);
  // A code is taken under any live key version, so a retired one cannot come back after a root bump.
  const codes: string[] = [];
  const refSets: string[][] = [];
  for (let salt = 0; salt < QUAD_SALTS; salt += 1) {
    const q = await quadOf(ctx.env, { ...spec, salt, keyVersion });
    codes.push(q);
    refSets.push(await quadRefsOf(ctx.env, spec.orgId, spec.mode, q));
  }
  const taken = await takenRefs(ctx.env.DB, spec.orgId, spec.mode, refSets.flat());
  const salt = refSets.findIndex((set) => !set.some((r) => taken.has(r)));
  if (salt < 0) {
    ctx.log.error('quad.mint_exhausted', {
      code: 'QUAD_CODE_EXHAUSTED',
      orgId: spec.orgId,
      source: spec.source,
    });
    throw new QuadCodeExhaustedError();
  }
  return {
    id: ctx.ids.id(),
    orgId: spec.orgId,
    mode: spec.mode,
    source: spec.source,
    passId: spec.passId,
    printId: spec.printId ?? null,
    ref: await quadRefOf(ctx.env, spec.orgId, spec.mode, codes[salt] as string, keyVersion),
    gen: spec.gen,
    salt,
    keyVersion,
    expiresAt: spec.expiresAt ?? null,
  };
}

/** The plan for a pass's code after a new scan code: one generation above any the pass has had. */
export async function planPassQuad(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode },
  scanCode: string,
): Promise<QuadPlan> {
  const gen = (await topGen(ctx.env.DB, pass.orgId, pass.id, 'pass')) + 1;
  return planQuad(ctx, {
    source: 'pass',
    orgId: pass.orgId,
    mode: pass.mode,
    passId: pass.id,
    fullKey: scanCode,
    gen,
  });
}

/** The plan for a rotated scan code: a rolling or guest pass gets no static row, and its live one is retired. */
export async function planRotatedPassQuad(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode },
  scanCode: string,
): Promise<PassQuadPlan> {
  if (!(await staticQuadEligible(ctx.env.DB, pass.orgId, pass.id)))
    return { retireOnly: true, passId: pass.id };
  return planPassQuad(ctx, pass, scanCode);
}

/** The plan for a new print's code (the 32-character print code is the full key). */
export async function planPrintQuad(
  ctx: ServiceContext,
  print: {
    id: string;
    passId: string;
    codePassId?: string | null;
    orgId: string;
    mode: Mode;
    keyVersion: number;
  },
): Promise<QuadPlan> {
  const fullKey = await printCodeOf(ctx.env, {
    ...print,
    passId: print.codePassId ?? print.passId,
  });
  return planQuad(ctx, {
    source: 'print',
    orgId: print.orgId,
    mode: print.mode,
    passId: print.passId,
    printId: print.id,
    fullKey,
    gen: 0,
  });
}

/** `XXXX XXXX` of a pass, recomputed from its scan code; null when the pass has no live row yet. */
export async function quadCodeOfPass(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode; scanCodeDigest: string | null },
): Promise<string | null> {
  const row = await liveQuadRow(ctx.env.DB, pass.orgId, pass.id, 'pass');
  if (!row) return null;
  // A rolling or guest pass has no static code.
  if (!(await staticQuadEligible(ctx.env.DB, pass.orgId, pass.id))) return null;
  let fullKey: string | null;
  try {
    fullKey = await scanCodeOf(ctx, pass);
  } catch (error) {
    if (!(error instanceof AppError) || error.code !== 'SCAN_CODE_SEAL_MISSING') throw error;
    ctx.log.error('quad.code_unavailable', { code: 'SCAN_CODE_SEAL_MISSING', orgId: pass.orgId });
    return null;
  }
  if (fullKey === null) return null;
  return quadText(
    await quadOf(ctx.env, {
      source: 'pass',
      orgId: pass.orgId,
      mode: pass.mode,
      fullKey,
      gen: row.gen,
      salt: row.salt,
      keyVersion: row.keyVersion,
    }),
  );
}

/** `XXXX XXXX` of each live print of a pass, by print id; a print with no row is left out. */
export async function quadCodesOfPrints(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode },
  prints: { id: string; codeKeyVersion: number }[],
): Promise<Map<string, string>> {
  const rows = await livePrintQuadRows(ctx.env.DB, pass.orgId, pass.id);
  const codePass = await codePassIds(ctx.env.DB, pass.orgId, pass.id);
  const out = new Map<string, string>();
  for (const print of prints) {
    const row = rows.get(print.id);
    if (!row) continue;
    const fullKey = await printCodeOf(ctx.env, {
      id: print.id,
      passId: codePass.get(print.id) ?? pass.id,
      orgId: pass.orgId,
      mode: pass.mode,
      keyVersion: print.codeKeyVersion,
    });
    out.set(
      print.id,
      quadText(
        await quadOf(ctx.env, {
          source: 'print',
          orgId: pass.orgId,
          mode: pass.mode,
          fullKey,
          gen: row.gen,
          salt: row.salt,
          keyVersion: row.keyVersion,
        }),
      ),
    );
  }
  return out;
}

/**
 * The plan for a guest pass's code. The full key is the pass id: nothing secret is stored, the server's key
 * makes the code, and a rotation moves `gen`.
 */
export async function planGuestQuad(
  ctx: ServiceContext,
  pass: { id: string; orgId: string; mode: Mode },
  expiresAt: number,
): Promise<QuadPlan> {
  const gen = (await topGen(ctx.env.DB, pass.orgId, pass.id, 'guest')) + 1;
  return planQuad(ctx, {
    source: 'guest',
    orgId: pass.orgId,
    mode: pass.mode,
    passId: pass.id,
    fullKey: pass.id,
    gen,
    expiresAt,
  });
}

/** `XXXX XXXX` of a planned guest row, for the build that goes with its insert. */
export async function guestTextOfPlan(ctx: ServiceContext, plan: QuadPlan): Promise<string> {
  return quadText(
    await quadOf(ctx.env, {
      source: 'guest',
      orgId: plan.orgId,
      mode: plan.mode,
      fullKey: plan.passId,
      gen: plan.gen,
      salt: plan.salt,
      keyVersion: plan.keyVersion,
    }),
  );
}
