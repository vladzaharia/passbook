import { describe, expect, it } from 'vitest';

// An org that stops being active ends its org sign-on sessions (`sessions.scope_org_id = org`) in the write that
// changes its status. The scan finds every `update('orgs', ...)` whose `set` names `status`: the enclosing
// function must also write sessions by scope_org_id, or be listed below with its reason.

const sources = import.meta.glob(
  ['../../**/*.ts', '!../../**/*.test.ts', '!../../**/*fixtures.ts'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

const TOP_LEVEL = /^(?:export\s+)?(?:async\s+)?function\s+(\w+)|^(?:export\s+)?const\s+(\w+)\s*=/gm;

/** The text of the `{ ... }` that opens at `open`, braces balanced. */
function block(text: string, open: number): string {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1);
  }
  return text.slice(open);
}

interface Writer {
  fn: string;
  revokes: boolean;
}

/** Each function that sets an org's status, with whether it also revokes sessions by scope_org_id. */
function statusWriters(text: string): Writer[] {
  const heads = [...text.matchAll(TOP_LEVEL)].map((m) => ({ at: m.index, fn: m[1] ?? m[2] ?? '' }));
  const found: Writer[] = [];
  for (const call of text.matchAll(/\.update\(\s*['"`]orgs['"`]/g)) {
    const setAt = text.indexOf('set:', call.index);
    const open = setAt < 0 ? -1 : text.indexOf('{', setAt);
    if (open < 0 || !/\bstatus\s*[:,}]/.test(block(text, open))) continue;
    const i = heads.findLastIndex((h) => h.at <= call.index);
    const start = heads[i]?.at ?? 0;
    const chunk = text.slice(start, heads[i + 1]?.at ?? text.length);
    const revokes =
      /\.update\(\s*['"`]sessions['"`][\s\S]*?scope_org_id/.test(chunk) ||
      chunk.includes('revokeOrgScopeSessions(');
    found.push({ fn: heads[i]?.fn ?? '(module)', revokes });
  }
  return found;
}

// Writes that do not leave active, with the reason they need no revocation.
const NOT_LEAVING_ACTIVE: Record<string, string> = {
  'org-lifecycle/repo-state.ts#reopenOrgRow': 'sets status active',
  'developer/repo-grants-reset.ts#reopenSandbox': 'sets status active',
  'orgs/repo-personal-lapse.ts#reactivateLapsed': 'sets status active',
};

describe('org sign-on sessions end where an org leaves active', () => {
  it('every status write revokes them or is listed', () => {
    const seen = new Set<string>();
    for (const [path, text] of Object.entries(sources))
      for (const w of statusWriters(text)) {
        const key = `${path.replace('../', '')}#${w.fn}`;
        seen.add(key);
        if (key in NOT_LEAVING_ACTIVE) continue;
        expect(w.revokes, `${key} sets orgs.status without revoking org sign-on sessions`).toBe(
          true,
        );
      }
    for (const key of Object.keys(NOT_LEAVING_ACTIVE)) expect(seen.has(key), key).toBe(true);
  });

  it('flags a new writer that does not revoke, and passes one that does', () => {
    const bad = [
      'export async function suspendSomehow(ctx) {',
      "  g.update('orgs', { set: { status: 'suspended', updated_at: 1 }, where: { id } });",
      '}',
    ].join('\n');
    expect(statusWriters(bad)).toEqual([{ fn: 'suspendSomehow', revokes: false }]);
    // Revoking in a neighbouring function does not cover it.
    const neighbour = `${bad}\nexport function other() { g.update('sessions', { where: { scope_org_id: 1 } }); }`;
    expect(statusWriters(neighbour)).toEqual([{ fn: 'suspendSomehow', revokes: false }]);
    const good = bad.replace(
      '}',
      "  g.update('sessions', { set: { revoked_at: 1 }, where: { scope_org_id: id } });\n}",
    );
    expect(statusWriters(good)).toEqual([{ fn: 'suspendSomehow', revokes: true }]);
    const viaRepo = bad.replace('}', '  await revokeOrgScopeSessions(ctx, id, 1);\n}');
    expect(statusWriters(viaRepo)).toEqual([{ fn: 'suspendSomehow', revokes: true }]);
  });

  it('ignores org writes that leave status alone', () => {
    expect(
      statusWriters("export function f() { g.update('orgs', { set: { name: 'x' }, where: {} }); }"),
    ).toEqual([]);
  });
});
