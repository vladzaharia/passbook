import {
  type KitPrintRequest,
  TrainingSetupSchema,
} from '../../../shared/contracts/scan-practice.ts';
import {
  KitControlsSchema,
  type TrainingSetupSave,
  type TrainingSetupState,
} from '../../../shared/contracts/scan-training-setup.ts';
import { batch } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt } from '../audit/repo.ts';
import { loadDoorInput } from '../prints/staff-kit-session.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';
import {
  latestControls,
  type TrainingSetupRow,
  trainingSetupRow,
  upsertTrainingSetup,
} from './repo-training-setup.ts';
import { loadFacts, moduleStates, roleStates } from './training-facts.ts';

function parse<T>(
  ctx: ServiceContext,
  orgId: string,
  schema: { safeParse(v: unknown): { success: boolean; data?: T } },
  raw: string,
): T | null {
  let out: { success: boolean; data?: T } | null = null;
  try {
    out = schema.safeParse(JSON.parse(raw));
  } catch {
    out = null;
  }
  if (out?.success) return out.data as T;
  ctx.log.warn('scan.training_setup.unreadable', { orgId, code: 'TRAINING_SETUP_UNREADABLE' });
  return null;
}

/**
 * The Door guide edition the saved setup prints now: what the console compares with the printed one.
 * Both sides are colour editions; greyscale is a view and is not part of the saved controls.
 */
async function editionOf(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  setup: KitPrintRequest['setup'],
  controls: TrainingSetupSave['controls'],
): Promise<string> {
  const input = await loadDoorInput(ctx, row, {
    ...controls,
    pieces: ['door_guide'],
    setup,
  });
  return input.meta.edition;
}

export async function trainingSetupState(
  ctx: ServiceContext,
  row: ScanningSessionRow,
): Promise<TrainingSetupState> {
  const own = await trainingSetupRow(ctx.env.DB, row.org_id, row.id);
  const setup = own ? parse(ctx, row.org_id, TrainingSetupSchema, own.setup) : null;
  const controls =
    (own ? parse(ctx, row.org_id, KitControlsSchema, own.controls) : null) ??
    (await latestControlsOf(ctx, row.org_id, row.mode));
  const facts = await loadFacts(ctx, row);
  // With no saved setup the states are those of a blank one, so the Console can offer the same choices.
  const read = setup ?? { preset: 'custom' as const, modulesOn: [], modulesOff: [], roles: [] };
  const lists = {
    modules: moduleStates(read, facts),
    roles: roleStates(read.roles, facts),
  };
  if (!own || !setup || !controls) return { setup: null, controls, currentEdition: null, ...lists };
  return {
    ...lists,
    setup: {
      ...setup,
      updatedAt: own.updated_at,
      updatedBy: own.updated_by,
      printedEdition: own.printed_edition,
    },
    controls,
    // Only a printed kit has an edition to compare with; the Door guide is not loaded otherwise.
    currentEdition: own.printed_edition ? await safeEditionOf(ctx, row, setup, controls) : null,
  };
}

async function safeEditionOf(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  setup: KitPrintRequest['setup'],
  controls: TrainingSetupSave['controls'],
): Promise<string | null> {
  try {
    return await editionOf(ctx, row, setup, controls);
  } catch (cause) {
    if (!(cause instanceof AppError)) throw cause;
    ctx.log.warn('scan.training_setup.edition_unavailable', {
      orgId: row.org_id,
      code: cause.code,
    });
    return null;
  }
}

async function latestControlsOf(ctx: ServiceContext, orgId: string, mode: string) {
  const row = await latestControls(ctx.env.DB, orgId, mode);
  return row ? parse(ctx, orgId, KitControlsSchema, row.controls) : null;
}

export async function saveTrainingSetup(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  actor: { type: 'user' | 'api_key'; id: string },
  body: TrainingSetupSave,
): Promise<TrainingSetupState> {
  const before = await trainingSetupRow(ctx.env.DB, row.org_id, row.id);
  const edition = body.printed ? await editionOf(ctx, row, body.setup, body.controls) : null;
  const next: TrainingSetupRow = {
    session_id: row.id,
    org_id: row.org_id,
    setup: JSON.stringify(body.setup),
    controls: JSON.stringify(body.controls),
    printed_edition: edition ?? before?.printed_edition ?? null,
    updated_at: ctx.clock.now(),
    updated_by: actor.id,
  };
  await batch(ctx.env.DB, [
    upsertTrainingSetup(ctx.env.DB, next),
    auditStmt(ctx.env.DB, ctx, {
      orgId: row.org_id,
      actorType: actor.type,
      actorId: actor.id,
      action: 'scanning.training_setup_saved',
      targetType: 'scanning_session',
      targetId: row.id,
      detail: {
        preset: body.setup.preset,
        roles: body.setup.roles,
        printed: body.printed,
      },
    }),
  ]);
  ctx.log.info('scan.training_setup.saved', { orgId: row.org_id });
  return trainingSetupState(ctx, row);
}
