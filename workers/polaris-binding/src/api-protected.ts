import { claim, claimAdmin } from './breaker.ts';
import { parseGroup } from './group-dto.ts';
import { assertEditable, readGroups, readUser, writeGroups } from './groups.ts';
import { alert, ctxMeta, meta, noteCall, refund } from './ledger.ts';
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
export function canonicalId(
  s: Shared,
  registry: Registry,
  role: ProtectedMemberRole,
): string | undefined {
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
        // Only a person adds an admin: a key or a job never does.
        if (admin && member && !c.actor.startsWith('user:'))
          refuse('Only a person can add a platform admin.');
      });
      const { registry, settings, keySubject } = await gate.requireWrite(m);
      if (admin && member && (await subjectClass(db, sub)) === null)
        await call.guard(m, () => refuse('The binding does not know this account.'));
      const groupIds = registry.entries.filter((e) => e.role === role).map((e) => e.id);
      const target = canonicalId(s, registry, role);
      if (!target) throw new IdpError('IDP_MISCONFIGURED', `The ${role} group is not placed.`);
      const dry = s.dry(c.dryRun);
      // `system` is self-declared by the caller, so the system ceiling is the effective one for users changes.
      const bucket = dry
        ? 'preview'
        : admin
          ? member
            ? 'admin_change'
            : 'admin_remove'
          : c.system
            ? 'users_change_system'
            : 'users_change';

      return call.ledgered(bucket, m, async (req, callId) => {
        let release = async () => {};
        let sent = false;
        // What an unsent change gives back: its breaker claim and its budget. A dry run spends only `preview`.
        // A failed refund must not replace the outcome it follows: it is alerted and the original goes on.
        const giveBack = async () => {
          try {
            await release();
            if (!dry) await refund(db, callId, bucket, m, deps.now());
          } catch {
            alert('error', 'binding.ledger_write_failed', { method: m.method, callId });
          }
        };
        try {
          const out = await withLock(db, `s:${sub}`, deps.now, () =>
            locked(
              req,
              callId,
              (f) => {
                release = f;
              },
              () => {
                sent = true;
              },
            ),
          );
          if (out.result === 'already') await giveBack();
          return out;
        } catch (error) {
          // Once the PUT went out the change counts, whatever came back (timeout, 5xx, failed read-back, drift).
          if (!sent) await giveBack();
          throw error;
        }
      });

      async function locked(
        req: Req,
        callId: string,
        onClaim: (release: () => Promise<void>) => void,
        onSend: () => void,
      ) {
        const user = await readUser(req, r, sub);
        const check = (groups: string[]) =>
          assertEditable(
            { isAdmin: user.isAdmin, disabled: user.disabled, groups },
            sub,
            registry,
            keySubject,
            member,
            'admin',
          );
        const heldIn = (groups: string[]) => groupIds.filter((id) => groups.includes(id));
        const done = (held: string[]) => (member ? held.length > 0 : held.length === 0);
        const groups = await readGroups(req, r, sub);
        check(groups);
        if (done(heldIn(groups))) return { result: 'already' as const, dryRun: false };
        if (admin && member) {
          // A verified address and a group no other app trusts: otherwise an add could sign someone in elsewhere.
          if (user.emailVerified !== true) refuse('This account has no verified email.');
          const res = await req('GET', r.group(target as string));
          if (!ok(res)) throw failure(res);
          if (parseGroup(res.body).clients.some((x) => x !== s.env.PASSBOOK_CLIENT_ID))
            throw new IdpError('IDP_IN_USE', 'Another app uses the platform admin group.');
        }
        const result = member ? ('added' as const) : ('removed' as const);
        const now = deps.now();
        if (admin) await claimAdmin(db, m, callId, member, now, { caps: settings.breaker, dry });
        else if (!member && !dry)
          onClaim(await claim(db, m, { removals: 1 }, now, { caps: settings.breaker, dry }));
        if (dry) {
          await noteCall(db, 'dry_run', m, now, 'dry_run');
          return { result, dryRun: true };
        }
        // Polaris ID replaces the whole list, so read it again right before the PUT: a group removed since the
        // first read (the admin group included) is not put back. The read-back after the PUT compares every
        // other group with this read; a difference is `IDP_DRIFT`, alerted as `binding.drift` and ledgered.
        const fresh = await readGroups(req, r, sub);
        check(fresh);
        const held = heldIn(fresh);
        if (done(held)) return { result: 'already' as const, dryRun: false };
        onSend();
        await writeGroups(req, r, sub, fresh, member ? [target as string] : [], member ? [] : held);
        return { result, dryRun: false };
      }
    },
  };
}
