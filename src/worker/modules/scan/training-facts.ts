import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import type { TrainingFacts } from '../../../shared/contracts/scan-training-setup.ts';
import { ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { lobbyHours } from '../prints/repo-staff-kit-lobby.ts';
import { dataSignals } from '../prints/repo-staff-kit-signals.ts';
import { acceptedForms } from '../prints/staff-kit-forms.ts';
import { acceptedTemplates } from '../prints/staff-kit-session.ts';
import { setupSignals } from '../prints/staff-kit-signals.ts';
import { storedAdmits } from './admits.ts';
import type { ScanningSessionRow } from './repo-scanning-sessions.ts';

/** What the session can support: the setup signals that hold, and whether a Lobby is paired. */
export async function trainingFacts(
  ctx: ServiceContext,
  row: ScanningSessionRow,
): Promise<TrainingFacts> {
  const settings = ScannerSettingsSchema.safeParse(JSON.parse(row.settings));
  const admits = storedAdmits(row.accepts);
  if (!settings.success || admits === undefined)
    throw new ValidationError('The session settings cannot be read.');
  const accepted = await acceptedTemplates(ctx, row, settings.data, admits);
  const [fromData, forms, lobby] = await Promise.all([
    dataSignals(ctx.env.DB, row.org_id, row.mode, row.id, accepted),
    acceptedForms(ctx, row.org_id, row.mode, accepted),
    lobbyHours(ctx.env.DB, row.org_id, row.mode, row.id),
  ]);
  const signals = new Set([
    ...setupSignals({
      settings: settings.data,
      hours: row.hours,
      eventIds: admits?.eventIds ?? [],
    }),
    ...fromData,
    ...(forms.printDesign ? (['print_design_template'] as const) : []),
    ...(forms.pickup ? (['pickup_template'] as const) : []),
  ]);
  return { signals: [...signals], lobby: lobby !== null };
}
