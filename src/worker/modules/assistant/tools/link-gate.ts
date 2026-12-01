import {
  canonicalTargets,
  OPAQUE,
  slotTargets,
  UNSAFE,
} from '../../../../passkit/template/actionable.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { type BuiltDraft, buildDraft } from './draft-build.ts';
import { loadDraft, memberTextOf, saveDraft } from './repo-draft.ts';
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
 * so a lookalike host differs). Empty means the draft adds nothing the member did not ask for. Pass the
 * manifests so bindings, input defaults and lookups count. A barcode or action target is known only if
 * the base had it in the same slot; text moves freely. A URL with userinfo or one that does not parse
 * is always introduced. A barcode payload with another scheme (`WIFI:`, `javascript:`) is known only
 * from the base slot or the member's verbatim text. An interpolated barcode or action binding is introduced unless the base has
 * the same binding in that slot or the member typed it.
 */
export function introducedTargets(
  base: unknown,
  draft: unknown,
  memberText: string,
  manifests: { base?: unknown; draft?: unknown } = {},
): string[] {
  const baseSlots = slotTargets(base, manifests.base);
  const inBase = new Set(baseSlots.flatMap((s) => (s.id ? [] : [s.target])));
  const inBaseSlot = new Set(baseSlots.flatMap((s) => (s.id ? [] : [`${s.slot}|${s.target}`])));
  const baseBindings = new Set(baseSlots.flatMap((s) => (s.id ? [s.id] : [])));
  const typed = new Set(canonicalTargets(memberText));
  const out = new Set<string>();
  for (const { target, slot, id } of slotTargets(draft, manifests.draft)) {
    if (id) {
      if (!baseBindings.has(id) && !memberText.includes(target)) out.add(target);
    } else if (target.startsWith(UNSAFE)) out.add(target.slice(UNSAFE.length));
    else if (target.startsWith(OPAQUE)) {
      const raw = target.slice(OPAQUE.length);
      if (!inBaseSlot.has(`${slot}|${target}`) && !memberText.normalize('NFKC').includes(raw))
        out.add(raw);
    } else if (typed.has(target)) continue;
    else if (!(slot === 'text' ? inBase.has(target) : inBaseSlot.has(`${slot}|${target}`)))
      out.add(target);
  }
  return [...out];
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
    { base: built.baseDoc.manifest, draft: built.doc.manifest },
  );
}

/**
 * The run's stored draft against the gate. When it adds links the member did not write, they are kept on
 * the draft (the run's `question` lists them) and returned.
 */
export async function holdUnconfirmed(ctx: ServiceContext, scope: ToolScope): Promise<string[]> {
  const draft = await loadDraft(ctx.env.DB, scope.orgId, scope.runId);
  if (!draft) return [];
  // A pass draft was gated when `check_pass_change` stored it; the links it held are on the draft.
  if ('passId' in draft.base) return draft.links ?? [];
  const links = await builtLinks(ctx, scope, await buildDraft(ctx, scope, draft));
  if (links.length > 0)
    await saveDraft(ctx.env.DB, scope.orgId, scope.runId, { ...draft, links }, ctx.clock.now());
  return links;
}
