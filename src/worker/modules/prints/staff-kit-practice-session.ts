import type { KitPrintRequest } from '../../../shared/contracts/scan-practice.ts';
import type { PersonaId } from '../../../shared/staff-training/personas.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { getPracticeKit, practicePrintCodes } from '../scan/practice-kit.ts';
import type { ScanningSessionRow } from '../scan/repo-scanning-sessions.ts';
import { readScopeRows } from '../settings/repo.ts';
import { templateNames } from './repo-staff-kit.ts';
import { passTemplates } from './repo-staff-kit-practice.ts';
import { formTemplates } from './repo-staff-kit-signals.ts';
import { editionOf } from './staff-kit-edition.ts';
import { acceptedForms } from './staff-kit-forms.ts';
import { approvalModeOf, orgFacts } from './staff-kit-org-facts.ts';
import { passArtOf } from './staff-kit-practice-art-load.ts';
import { PACK_COPY } from './staff-kit-practice-copy.ts';
import { factsOfSettings } from './staff-kit-practice-facts.ts';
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

/** Where a pack gets its practice codes: the session's practice kit, server side only. */
export type PracticeCodeSource = (
  ctx: ServiceContext,
  row: ScanningSessionRow,
  templateIds: readonly string[],
) => Promise<PracticeCodes>;

/**
 * The kit's current passes, read through its server-only export. A template's code is the scan code of the
 * kit pass built on that template; a template with no kit pass has no code and prints none.
 */
export const kitPracticeCodes: PracticeCodeSource = async (ctx, row, templateIds) => {
  const [passes, kit] = await Promise.all([
    practicePrintCodes(ctx, row.org_id, row.id, null),
    getPracticeKit(ctx, row, null),
  ]);
  const byPersona: PracticeCodes['byPersona'] = {};
  for (const p of passes) if (p.personaId) byPersona[p.personaId as PersonaId] = p.scanCode;
  if (!byPersona.p1)
    throw new ConflictError('The practice kit is not ready. Try again in a minute.');
  return {
    byPersona,
    byTemplate: await templateCodes(ctx, row.org_id, passes, templateIds),
    notFound: kit.notFoundCode,
  };
};

/** The code of the kit pass on each template; the shared forms pass (no persona) wins over a persona pass. */
export async function templateCodes(
  ctx: ServiceContext,
  orgId: string,
  passes: readonly { passId: string; personaId: string | null; scanCode: string }[],
  templateIds: readonly string[],
): Promise<Record<string, string>> {
  if (passes.length === 0 || templateIds.length === 0) return {};
  const results = await passTemplates(
    ctx.env.DB,
    orgId,
    passes.map((p) => p.passId),
  );
  const wanted = new Set(templateIds);
  const out: Record<string, string> = {};
  const rank = (personaId: string | null) => (personaId === null ? 0 : personaId === 'p1' ? 1 : 2);
  const best: Record<string, number> = {};
  for (const r of results) {
    if (!wanted.has(r.template_id)) continue;
    const p = passes.find((x) => x.passId === r.id);
    if (!p) continue;
    const k = rank(p.personaId);
    if (best[r.template_id] === undefined || k < (best[r.template_id] ?? 9)) {
      best[r.template_id] = k;
      out[r.template_id] = p.scanCode;
    }
  }
  return out;
}

/** Everything the Practice pack prints for a session, resolved from the session, the org and the request. */
export async function loadPracticeInput(
  ctx: ServiceContext,
  row: ScanningSessionRow,
  req: KitPrintRequest,
  codesOf: PracticeCodeSource = kitPracticeCodes,
): Promise<PracticeInput> {
  const door = await loadDoorInput(ctx, row, req);
  const org = await orgFacts(ctx, row.org_id, row.mode);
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
      art: await passArtOf(
        ctx,
        r.id,
        names.find((n) => n.id === r.id)?.name ?? r.id,
        door.meta.orgName,
      ),
      forms: (await acceptedForms(ctx, row.org_id, row.mode, [r.id])).forms,
      paperSize: r.has_paper === 1 ? r.paper_size : null,
    })),
  );
  const edition = editionOf({
    door: door.meta.edition,
    setup: req.setup,
    title,
    logo: door.meta.logo?.id,
  });
  return {
    door: { ...door, meta: { ...door.meta, edition } },
    title,
    preset: req.setup.preset,
    paper: req.paper,
    templates,
    codes,
    approvalMode: approvalModeOf(org, row.remote_approvals === 1),
    lobby: req.setup.roles.includes('kiosk'),
    facts: factsOfSettings(row.settings),
  };
}
