import { describe, expect, it } from 'vitest';

// Every path that ends a person's membership or access in an org must end their org sign-on sessions there:
// by `revokeOrgSsoSessions`, or by a cover named below. The scan is structural, so a new removal path fails
// until it revokes or is listed with its reason.

const sources = import.meta.glob(
  ['../../**/*.ts', '!../../**/*.test.ts', '!../../**/*fixtures.ts'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
) as Record<string, string>;
const at = (path: string): string => {
  const text = sources[path];
  if (text === undefined) throw new Error(`missing source ${path}`);
  return text;
};

const UPDATE_FORM = /\.update\(\s*['"`]org_memberships|UPDATE\s+(?:OR\s+\w+\s+)?org_memberships/;
// A delete, or a replace, removes a membership whether or not the statement names revoked_at.
const DELETE_FORM =
  /\.delete\(\s*['"`]org_memberships|DELETE\s+FROM\s+org_memberships|REPLACE\s+INTO\s+org_memberships/;
const writesMembership = (text: string): RegExpExecArray | null =>
  DELETE_FORM.exec(text) ?? (/revoked_at/.test(text) ? UPDATE_FORM.exec(text) : null);

const ANY_WRITE = new RegExp(`(?:${DELETE_FORM.source})|(?:${UPDATE_FORM.source})`, 'g');

/** Every exported function in `text` that writes a membership's end (an update counts only if it sets revoked_at). */
function endingIn(text: string, path: string): string[] {
  const exports = [...text.matchAll(/export (?:async )?function (\w+)/g)];
  const names = new Set<string>();
  for (const write of text.matchAll(ANY_WRITE)) {
    const i = exports.findLastIndex((e) => e.index < write.index);
    const fn = exports[i];
    if (!fn) throw new Error(`${path} writes org_memberships outside an exported function`);
    const body = text.slice(fn.index, exports[i + 1]?.index ?? text.length);
    if (DELETE_FORM.test(write[0]) || /revoked_at/.test(body)) names.add(fn[1] as string);
  }
  return [...names];
}

/** The exported repo functions that write a membership's end, found by scanning the source. */
function endingFunctions(): Map<string, string> {
  const found = new Map<string, string>();
  for (const [path, text] of Object.entries(sources))
    for (const name of endingIn(text, path)) found.set(name, path);
  return found;
}

const TOP_LEVEL = /^(?:export\s+)?(?:async\s+)?function\s+\w+|^(?:export\s+)?const\s+\w+\s*=/m;

/** The top-level functions of `text` that call `name(`, with whether each one revokes (or is covered). */
function callersOf(text: string, name: string, covers: readonly string[]) {
  const starts = [0];
  for (const m of text.matchAll(new RegExp(TOP_LEVEL.source, 'gm'))) starts.push(m.index);
  const call = new RegExp(`\\b${name}\\(`);
  return starts.flatMap((start, i) => {
    const chunk = text.slice(start, starts[i + 1] ?? text.length);
    if (!call.test(chunk)) return [];
    const head =
      /^(?:export\s+)?(?:async\s+)?(?:function|const)\s+(\w+)/.exec(chunk)?.[1] ?? '(module)';
    return [{ fn: head, ok: ['revokeOrgSsoSessions(', ...covers].some((c) => chunk.includes(c)) }];
  });
}

// Each ending function, with the file that defines it.
const ENDING: Record<string, string> = {
  endMembership: '../org-scim/repo-grants.ts',
  replaceMembership: '../orgs/repo-member-replace.ts',
  revokeActiveMembership: '../orgs/repo-member-writes.ts',
  revokeOrgCredentialsSince: '../orgs/repo-credentials.ts',
};

// A role change keeps the person's membership under a new row: their org sign-on sessions read the role live,
// and their staff links, staff sign-in and Polaris ID sessions stay. Only paths that end the membership revoke.
// Keyed by ending function, then `<file>#<calling function>`.
const KEEPS_MEMBERSHIP: Record<string, string[]> = {
  replaceMembership: ['../orgs/membership-replace.ts#changeOrgMemberRoles'],
};

// Callers that cover through another call, with the call that does it.
const COVERED_BY: Record<string, { call: string; why: string }> = {
  '../orgs/service-credentials.ts': {
    call: 'revokeAllForUser(',
    why: 'credential reset revokes every session of each member, by user_id, org sign-on rows included',
  },
};

describe('org sign-on revocation at every membership end', () => {
  it('knows every function that ends a membership', () => {
    expect(Object.fromEntries(endingFunctions())).toEqual(ENDING);
  });

  for (const [name, definedIn] of Object.entries(ENDING)) {
    it(`every calling function of ${name} revokes or is covered`, () => {
      const callers = Object.entries(sources).filter(
        ([path, text]) => path !== definedIn && new RegExp(`\\b${name}\\(`).test(text),
      );
      expect(callers.length).toBeGreaterThan(0);
      for (const [path, text] of callers) {
        const cover = COVERED_BY[path]?.call;
        for (const site of callersOf(text, name, cover ? [cover] : []))
          if (!KEEPS_MEMBERSHIP[name]?.includes(`${path}#${site.fn}`))
            expect(
              site.ok,
              `${path}: ${site.fn} ends a membership via ${name} without revoking org sign-on sessions`,
            ).toBe(true);
      }
    });
  }

  it('flags a function without revocation in a file that revokes elsewhere', () => {
    const text = [
      'export async function removeA(ctx) {',
      '  await endMembership(ctx);',
      '  await revokeOrgSsoSessions(ctx);',
      '}',
      'export async function removeB(ctx) {',
      '  await endMembership(ctx);',
      '}',
      'export const removeC = async (ctx) => {',
      '  await endMembership(ctx);',
      '};',
    ].join('\n');
    expect(callersOf(text, 'endMembership', [])).toEqual([
      { fn: 'removeA', ok: true },
      { fn: 'removeB', ok: false },
      { fn: 'removeC', ok: false },
    ]);
    expect(callersOf(text, 'endMembership', ['endMembership(ctx);'])).toEqual([
      { fn: 'removeA', ok: true },
      { fn: 'removeB', ok: true },
      { fn: 'removeC', ok: true },
    ]);
  });

  it('finds every ending function in a file, not only the first', () => {
    const text = [
      'export async function endA(g) {',
      "  g.delete('org_memberships', { where: { id } });",
      '}',
      'export async function rename(g) {',
      "  g.update('org_memberships', { set: { roles } });",
      '}',
      'export async function endB(g) {',
      "  g.update('org_memberships', { set: { revoked_at: now } });",
      '}',
    ].join('\n');
    expect(endingIn(text, 'x.ts')).toEqual(['endA', 'endB']);
  });

  it('recognises every membership delete form', () => {
    for (const text of [
      "await g.delete('org_memberships', { where: { id } });",
      'DELETE FROM org_memberships WHERE id = ?',
      'INSERT OR REPLACE INTO org_memberships (id) VALUES (?)',
      "g.update('org_memberships', { set: { revoked_at: now } }); // revoked_at",
      'UPDATE org_memberships SET revoked_at = ?',
    ])
      expect(writesMembership(text), text).not.toBeNull();
    expect(writesMembership("g.update('org_memberships', { set: { roles } })")).toBeNull();
  });

  it('revokes at each named removal path', () => {
    const revokes: Record<string, string> = {
      'member removal': '../orgs/membership-service.ts',
      'removeDeveloper and endSponsor': '../dev-access/service-remove.ts',
      'idp offboard': '../idp/service-offboard.ts',
      'SCIM deactivate and remove': '../org-scim/service.ts',
    };
    for (const [what, path] of Object.entries(revokes))
      expect(at(path), what).toContain('revokeOrgSsoSessions(');
  });

  it('leaves staff links and sessions alone on a role change', () => {
    expect(at('../orgs/membership-replace.ts')).not.toContain('revokeOrgSsoSessions');
  });

  it('covers the paths that end access without a membership write', () => {
    // User disable: every session of the user is revoked by user_id, org sign-on rows included.
    expect(at('../users/repo.ts')).toMatch(
      /g\.update\('sessions', \{\s*set: \{ revoked_at: now \},\s*where: \{ user_id: userId, revoked_at: null \}/,
    );
    // Org deletion: the org's own sessions are purged with it (the column references orgs).
    expect(at('../org-lifecycle/repo-plan.ts')).toContain(
      "table: 'sessions', where: 'scope_org_id = ?1'",
    );
    // Credential reset: see COVERED_BY.
    expect(COVERED_BY['../orgs/service-credentials.ts']?.call).toBe('revokeAllForUser(');
  });

  it('writes memberships only in the listed repo files', () => {
    const writers = Object.entries(sources)
      .filter(([, text]) => writesMembership(text) !== null)
      .map(([path]) => path)
      .sort();
    expect(writers).toEqual(Object.values(ENDING).sort());
  });
});
