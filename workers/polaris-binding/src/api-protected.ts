import { claim } from './breaker.ts';
import { parseGroup } from './group-dto.ts';
import { assertEditable, readGroups, readUser, writeGroups } from './groups.ts';
import { ctxMeta, meta, noteCall } from './ledger.ts';
import { withLock } from './lock.ts';
import { failure, ok, type Req } from './pocket-http.ts';
import { assertCtx, assertSubject, memberWrites, refuse } from './policy.ts';
import type { Registry } from './registry.ts';
import { parseRenames } from './registry-renames.ts';
import type { Shared } from './shared.ts';
import { subjectClass } from './store-grants.ts';
import {
  IdpError,
  type IdpRpc,
  PROTECTED_MEMBER_ROLES,
  type ProtectedMemberRole,
} from './types.ts';

/** The group an add targets: the rename target's name, else a prefixed name, else the first one of the role. */
function canonicalId(s: Shared, registry: Registry, role: ProtectedMemberRole): string | undefined {
  const renamed = (parseRenames(s.env) ?? []).filter((r) => r.role === role).map((r) => r.to);
  const mine = registry.entries.filter((e) => e.role === role);
  return (
    mine.find((e) => renamed.includes(e.name)) ??
    mine.find((e) => e.name.startsWith(s.env.GROUP_PREFIX)) ??
    mine[0]
  )?.id;
}

/** Membership of the platform admin and users groups: the only way the binding writes either. */
export function protectedApi(s: Shared): Pick<IdpRpc, 'setProtectedMember'> {
  const { db, deps, r, call, gate } = s;

  return {
    async setProtectedMember(subject, role, member, ctx) {
      const c = await call.guard(meta('setProtectedMember'), () => assertCtx(ctx));
      const m0 = ctxMeta('setProtectedMember', c);
      const sub = await call.guard(m0, () => {
        if (!(PROTECTED_MEMBER_ROLES as readonly string[]).includes(role))
          refuse('Invalid protected role.');
        if (typeof member !== 'boolean') refuse('Invalid member flag.');
        return assertSubject(subject);
      });
      const admin = role === 'platform_admin';
      // Role, subject and direction, the same labels `apply` writes.
      const m = { ...m0, target: sub, role, delta: `${member ? '+' : '-'}${role}` };
      await call.guard(m, () => {
        if (!memberWrites(s.env).includes(role)) refuse('Membership changes are switched off.');
      });
      const { registry, settings, keySubject } = await gate.requireWrite(m);
      if (admin && member && (await subjectClass(db, sub)) === null)
        await call.guard(m, () => refuse('The binding does not know this account.'));
      const groupIds = registry.entries.filter((e) => e.role === role).map((e) => e.id);
      const target = canonicalId(s, registry, role);
      if (!target) throw new IdpError('IDP_MISCONFIGURED', `The ${role} group is not placed.`);
      const dry = s.dry(c.dryRun);
      const bucket = c.dryRun
        ? 'preview'
        : admin
          ? 'admin_change'
          : c.system
            ? 'users_change_system'
            : 'users_change';

      return call.ledgered(bucket, m, (req) =>
        withLock(db, `s:${sub}`, deps.now, () => locked(req)),
      );

      async function locked(req: Req) {
        const user = await readUser(req, r, sub);
        const groups = await readGroups(req, r, sub);
        assertEditable(
          { isAdmin: user.isAdmin, disabled: user.disabled, groups },
          sub,
          registry,
          keySubject,
          member,
          'admin',
        );
        const held = groupIds.filter((id) => groups.includes(id));
        if (member ? held.length : !held.length)
          return { result: 'already' as const, dryRun: false };
        if (admin && member) {
          // A verified address and a group no other app trusts: otherwise an add could sign someone in elsewhere.
          if (user.emailVerified !== true) refuse('This account has no verified email.');
          const res = await req('GET', r.group(target as string));
          if (!ok(res)) throw failure(res);
          if (parseGroup(res.body).clients.some((x) => x !== s.env.PASSBOOK_CLIENT_ID))
            throw new IdpError('IDP_IN_USE', 'Another app uses the platform admin group.');
        }
        const result = member ? ('added' as const) : ('removed' as const);
        await claim(db, m, { admins: admin ? 1 : 0 }, deps.now(), {
          caps: settings.breaker,
          dry,
        });
        if (dry) {
          await noteCall(db, 'dry_run', m, deps.now(), 'dry_run');
          return { result, dryRun: true };
        }
        await writeGroups(
          req,
          r,
          sub,
          groups,
          member ? [target as string] : [],
          member ? [] : held,
        );
        return { result, dryRun: false };
      }
    },
  };
}
