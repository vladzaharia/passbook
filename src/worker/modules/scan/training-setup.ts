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

function parse<T>(schema: { safeParse(v: unknown): { success: boolean; data?: T } }, raw: string) {
  try {
    const out = schema.safeParse(JSON.parse(raw));
    return out.success ? (out.data as T) : null;
  } catch {
    return null;
  }
}

/** The Door guide edition the saved setup prints now: what the console compares with the printed one. */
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
  const setup = own ? parse(TrainingSetupSchema, own.setup) : null;
  const controls =
    (own ? parse(KitControlsSchema, own.controls) : null) ??
    (await latestControlsOf(ctx, row.org_id));
  if (!own || !setup || !controls) return { setup: null, controls, currentEdition: null };
  return {
    setup: {
      ...setup,
      updatedAt: own.updated_at,
      updatedBy: own.updated_by,
      printedEdition: own.printed_edition,
    },
    controls,
    currentEdition: await editionOf(ctx, row, setup, controls),
  };
}

async function latestControlsOf(ctx: ServiceContext, orgId: string) {
  const row = await latestControls(ctx.env.DB, orgId);
  return row ? parse(KitControlsSchema, row.controls) : null;
}

export async function saveTrainingSetup(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  userId: string,
  body: TrainingSetupSave,
): Promise<TrainingSetupState> {
  const before = await trainingSetupRow(ctx.env.DB, row.org_id, row.id);
  const edition = await editionOf(ctx, row, body.setup, body.controls);
  const next: TrainingSetupRow = {
    session_id: row.id,
    org_id: row.org_id,
    setup: JSON.stringify(body.setup),
    controls: JSON.stringify(body.controls),
    printed_edition: body.printed ? edition : (before?.printed_edition ?? null),
    updated_at: ctx.clock.now(),
    updated_by: userId,
  };
  await batch(ctx.env.DB, [
    upsertTrainingSetup(ctx.env.DB, next),
    auditStmt(ctx.env.DB, ctx, {
      orgId: row.org_id,
      actorType: 'user',
      actorId: userId,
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
