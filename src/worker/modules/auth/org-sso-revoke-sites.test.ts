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

const MEMBERSHIP_WRITE =
  /\.update\(\s*'org_memberships'|UPDATE\s+org_memberships|DELETE\s+FROM\s+org_memberships/;

/** The exported repo functions that write a membership's end, found by scanning the source. */
function endingFunctions(): Map<string, string> {
  const found = new Map<string, string>();
  for (const [path, text] of Object.entries(sources)) {
    const write = MEMBERSHIP_WRITE.exec(text);
    if (!write || !/revoked_at/.test(text)) continue;
    const before = text.slice(0, write.index);
    const names = [...before.matchAll(/export (?:async )?function (\w+)/g)];
    const name = names.at(-1)?.[1];
    if (!name) throw new Error(`${path} writes org_memberships outside an exported function`);
    found.set(name, path);
  }
  return found;
}

// Each ending function, with the file that defines it.
const ENDING: Record<string, string> = {
  endMembership: '../org-scim/repo-grants.ts',
  replaceMembership: '../orgs/repo-member-replace.ts',
  revokeActiveMembership: '../orgs/repo-member-writes.ts',
  revokeOrgCredentialsSince: '../orgs/repo-credentials.ts',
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
    it(`every caller of ${name} revokes or is covered`, () => {
      const callers = Object.entries(sources).filter(
        ([path, text]) => path !== definedIn && new RegExp(`\\b${name}\\(`).test(text),
      );
      expect(callers.length).toBeGreaterThan(0);
      for (const [path, text] of callers) {
        const cover = COVERED_BY[path];
        const ok = text.includes('revokeOrgSsoSessions(') || (cover && text.includes(cover.call));
        expect(
          ok,
          `${path} ends a membership via ${name} without revoking org sign-on sessions`,
        ).toBe(true);
      }
    });
  }

  it('revokes at each named removal path', () => {
    const revokes: Record<string, string> = {
      'member removal': '../orgs/membership-service.ts',
      'role replace': '../orgs/membership-replace.ts',
      'removeDeveloper and endSponsor': '../dev-access/service-remove.ts',
      'idp offboard': '../idp/service-offboard.ts',
      'SCIM deactivate and remove': '../org-scim/service.ts',
    };
    for (const [what, path] of Object.entries(revokes))
      expect(at(path), what).toContain('revokeOrgSsoSessions(');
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
      .filter(([, text]) => MEMBERSHIP_WRITE.test(text) && /revoked_at/.test(text))
      .map(([path]) => path)
      .sort();
    expect(writers).toEqual(Object.values(ENDING).sort());
  });
});
