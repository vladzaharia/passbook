import { actionableValues, canonicalTargets } from '../../../../passkit/template/actionable.ts';
import { all } from '../../../platform/db.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { type BuiltDraft, buildDraft } from './draft-build.ts';
import { loadDraft, saveDraft } from './repo-draft.ts';
import type { ToolScope } from './types.ts';

export const LINK_UNCONFIRMED = 'AI_LINK_UNCONFIRMED';

/** Pass keys that point outside the pass; an assistant op never writes them. */
const REFUSED_KEYS = new Set(['appLaunchURL', 'associatedStoreIdentifiers']);

/** The first refused pass key an op names, as a key or as the `key` of a prop op. */
export function refusedKeyIn(ops: unknown): string | null {
  if (Array.isArray(ops)) {
    for (const o of ops) {
      const found = refusedKeyIn(o);
      if (found) return found;
    }
    return null;
  }
  if (typeof ops !== 'object' || ops === null) return null;
  for (const [k, v] of Object.entries(ops)) {
    if (REFUSED_KEYS.has(k)) return k;
    if (k === 'key' && typeof v === 'string' && REFUSED_KEYS.has(v)) return v;
    const found = refusedKeyIn(v);
    if (found) return found;
  }
  return null;
}

/**
 * Tappable targets the draft carries that the base did not and the member did not type (canonical form,
 * so a lookalike host differs). Empty means the draft adds nothing the member did not ask for.
 */
export function introducedTargets(base: unknown, draft: unknown, memberText: string): string[] {
  const known = new Set([...actionableValues(base), ...canonicalTargets(memberText)]);
  return actionableValues(draft).filter((t) => !known.has(t));
}

/** What the member typed in the thread: the description and every follow-up (never images or tool output). */
export async function memberTextOf(db: D1Database, orgId: string, runId: string): Promise<string> {
  const rows = await all<{ content: string }>(
    db,
    `SELECT content FROM ai_run_messages
     WHERE org_id = ? AND seq = 0 AND thread_id = (SELECT thread_id FROM ai_runs WHERE org_id = ? AND id = ?)
     ORDER BY created_at`,
    [orgId, orgId, runId],
  );
  return rows.map((r) => r.content).join('\n');
}

/** The targets of a built draft that need the member's confirmation. */
export async function builtLinks(
  ctx: ServiceContext,
  scope: ToolScope,
  built: BuiltDraft,
): Promise<string[]> {
  return introducedTargets(
    built.baseDoc.passJson,
    built.doc.passJson,
    await memberTextOf(ctx.env.DB, scope.orgId, scope.runId),
  );
}

/**
 * The run's stored draft against the gate. When it adds links the member did not write, they are kept on
 * the draft (the run's `question` lists them) and returned.
 */
export async function holdUnconfirmed(ctx: ServiceContext, scope: ToolScope): Promise<string[]> {
  const draft = await loadDraft(ctx.env.DB, scope.orgId, scope.runId);
  if (!draft) return [];
  const links = await builtLinks(ctx, scope, await buildDraft(ctx, scope, draft));
  if (links.length > 0)
    await saveDraft(ctx.env.DB, scope.orgId, scope.runId, { ...draft, links }, ctx.clock.now());
  return links;
}
