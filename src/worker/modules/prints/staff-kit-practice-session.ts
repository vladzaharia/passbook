import type { KitPrintRequest } from '../../../shared/contracts/scan-practice.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { readScopeRows } from '../settings/repo.ts';
import { templateNames } from './repo-staff-kit.ts';
import { formTemplates } from './repo-staff-kit-signals.ts';
import { editionOf } from './staff-kit-edition.ts';
import { acceptedForms } from './staff-kit-forms.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import type { PracticeCodes, PracticeInput } from './staff-kit-practice-input.ts';
import { loadDoorInput } from './staff-kit-session.ts';

/** The org setting that renames the printed document; the setting UI writes it. */
export const REHEARSAL_TITLE_KEY = 'rehearsal.title';
const TITLE_MAX = 60;

/** The document title: the org's own when set, else "Rehearsal Guide". */
export async function rehearsalTitleOf(ctx: ServiceContext, orgId: string): Promise<string> {
  const row = (await readScopeRows(ctx.env.DB, `org:${orgId}`)).find(
    (r) => r.key === REHEARSAL_TITLE_KEY,
  );
  if (!row) return PACK_COPY.title;
  try {
    const v: unknown = JSON.parse(row.value);
    const t = typeof v === 'string' ? v.trim() : '';
    return t === '' ? PACK_COPY.title : t.slice(0, TITLE_MAX);
  } catch {
    return PACK_COPY.title;
  }
}

/**
 * Where a pack gets its practice codes: the session's practice kit, server side only.
 * Wired to the kit's own export once it lands; until then a pack cannot print.
 */
export type PracticeCodeSource = (
  ctx: ServiceContext,
  row: ScanningSessionRow,
  templateIds: readonly string[],
) => Promise<PracticeCodes>;

export const noPracticeKit: PracticeCodeSource = async () => {
  throw new ConflictError('The practice kit is not ready. Try again in a minute.');
};

/** Everything the Practice pack prints for a session, resolved from the session, the org and the request. */
export async function loadPracticeInput(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  req: KitPrintRequest,
  codesOf: PracticeCodeSource = noPracticeKit,
): Promise<PracticeInput> {
  const door = await loadDoorInput(ctx, row, req);
  const rows = await formTemplates(ctx.env.DB, row.org_id, null);
  const ids = rows.map((r) => r.id);
  const [names, title, codes] = await Promise.all([
    templateNames(ctx.env.DB, row.org_id, ids),
    rehearsalTitleOf(ctx, row.org_id),
    codesOf(ctx, row, ids),
  ]);
  const templates = await Promise.all(
    rows.map(async (r) => ({
      id: r.id,
      name: names.find((n) => n.id === r.id)?.name ?? r.id,
      forms: (await acceptedForms(ctx, row.org_id, row.mode, [r.id])).forms,
      paperSize: r.has_paper === 1 ? r.paper_size : null,
    })),
  );
  const edition = editionOf({ door: door.meta.edition, setup: req.setup, title });
  return {
    door: { ...door, meta: { ...door.meta, edition } },
    title,
    preset: req.setup.preset,
    paper: req.paper,
    templates,
    codes,
    lobby: req.setup.roles.includes('kiosk'),
  };
}
