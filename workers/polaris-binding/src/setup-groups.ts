import { assertNotFrozen } from './freeze.ts';
import { createRoleGroup } from './group-create.ts';
import { adoptable, parseGroup } from './group-dto.ts';
import { exactHit } from './group-find.ts';
import { noteCall } from './ledger.ts';
import { failure, ok, type Req } from './pocket-http.ts';
import type { Registry } from './registry.ts';
import { parseRenames } from './registry-renames.ts';
import { applyRename, planRename, type RenamePlan } from './setup-rename.ts';
import { setupRunner } from './setup-shell.ts';
import type {
  GroupAction,
  GroupPlanRow,
  PlaceResult,
  RolePlacement,
  RoleState,
  SetupRpc,
} from './setup-types.ts';
import type { Shared } from './shared.ts';
import { invalidateHealth } from './store.ts';
import { recordRoleGroup } from './store-groups.ts';
import { type Role, WRITABLE_ROLES } from './types.ts';

export interface Plan {
  roles: Record<string, RoleState>;
  /** Existing groups to record: protected ones, and adopted writable ones. */
  record: { role: Role; id: string; name: string; protected: boolean }[];
  /** `key` is the record key: the role, or `<role>:<name>` for the protected `users` group. */
  create: { role: Role; key: string; name: string; friendlyName: string }[];
  /** Legacy groups to rename in place: only with `opts.rename`, and never recorded under their old name. */
  rename: RenamePlan[];
  /** One row per role: the group name and what setup does with it. */
  groupPlan: GroupPlanRow[];
}

const RANK: RoleState[] = ['configured', 'placed', 'adopt', 'create', 'in_use', 'missing'];

/** What `placeRoleGroups` would do for every configured role. Reads only. */
export async function planRoles(
  s: Shared,
  req: Req,
  registry: Registry,
  opts: { rename?: boolean } = {},
): Promise<Plan> {
  const base = s.gate.peek();
  const plan: Plan = { roles: {}, record: [], create: [], rename: [], groupPlan: [] };
  const set = (role: string, state: RoleState) => {
    const had = plan.roles[role];
    if (had === undefined || RANK.indexOf(state) < RANK.indexOf(had)) plan.roles[role] = state;
  };
  const rows: GroupPlanRow[] = [];
  const row = (role: string, name: string, action: GroupAction, reason?: string) =>
    rows.push({ role, name, action, ...(reason ? { reason } : {}) });
  // Renames decided first: a ready one stands in for the old group, a keep or blocked one only labels the row.
  const decided = new Map<string, GroupPlanRow>();
  const ready = new Map<string, RenamePlan>();
  for (const rn of parseRenames(s.env) ?? []) {
    const d = await planRename(s, req, registry, rn);
    if (!d) continue;
    decided.set(rn.role, d.row);
    if (d.ready) ready.set(rn.role, d.ready);
  }
  const applying = (role: string) => opts.rename === true && ready.has(role);
  // A protected role with a planned rename (not yet recorded) records nothing under its old name: that would lock the rename out.
  const held = (role: string) => {
    const d = decided.get(role);
    return d && (d.action === 'rename' || d.action === 'blocked') && d.reason !== 'rename_recorded'
      ? d
      : undefined;
  };
  for (const e of registry.entries) {
    set(e.role, base?.entries.some((b) => b.role === e.role) ? 'configured' : 'placed');
    row(e.role, e.name, 'done');
  }
  for (const u of registry.unplaced) {
    const id = await exactHit(s.r, req, u.name);
    if (id === null) {
      if (applying(u.role)) {
        set(u.role, 'adopt');
        row(u.role, u.name, 'use');
        continue;
      }
      set(u.role, 'create');
      row(u.role, u.name, 'create');
      plan.create.push({
        role: u.role,
        key: u.role,
        name: u.name,
        friendlyName: u.friendlyName,
      });
      continue;
    }
    const res = await req('GET', s.r.group(id));
    if (!ok(res)) throw failure(res);
    if (adoptable(parseGroup(res.body), s.env.PASSBOOK_CLIENT_ID)) {
      set(u.role, 'adopt');
      row(u.role, u.name, 'use');
      plan.record.push({ role: u.role, id, name: u.name, protected: false });
    } else {
      set(u.role, 'in_use');
      row(u.role, u.name, 'blocked', 'in_use');
    }
  }
  for (const u of registry.unplacedProtected) {
    const id = await exactHit(s.r, req, u.name);
    // A group the registry already has under another role is never recorded twice.
    if (id === null || registry.allIds.includes(id)) {
      set(u.role, id === null ? 'missing' : 'placed');
      row(u.role, u.name, id === null ? 'missing' : 'done');
      continue;
    }
    if (!applying(u.role) && held(u.role)?.from === u.name) {
      set(u.role, 'missing');
      continue;
    }
    set(u.role, 'adopt');
    // The group being renamed is recorded once, under its new name, by the rename.
    if (applying(u.role) && ready.get(u.role)?.id === id) continue;
    row(u.role, u.name, 'use');
    plan.record.push({ role: u.role, id, name: u.name, protected: true });
  }
  // Only `users`: with none of its names present, make the first prefixed one. Never the admin group.
  const prefix = s.env.GROUP_PREFIX;
  const taken = new Set(
    registry.unplacedProtected.filter((u) => u.role !== 'users').map((u) => u.name),
  );
  if (plan.roles.users === 'missing' && !held('users')) {
    const u = registry.unplacedProtected.find(
      (x) => x.role === 'users' && x.name.startsWith(prefix) && !/admin/i.test(x.name),
    );
    if (u && !taken.has(u.name)) {
      plan.roles.users = 'create';
      row('users', u.name, 'create');
      plan.create.push({
        role: 'users',
        key: `users:${u.name}`,
        name: u.name,
        friendlyName: u.friendlyName,
      });
    }
  }
  if (opts.rename) plan.rename = [...ready.values()];
  plan.groupPlan = finishRows(rows, decided, registry);
  return plan;
}

/** One group per role: a decided rename wins, a protected role's absent names yield to a found one. */
function finishRows(
  rows: GroupPlanRow[],
  decided: Map<string, GroupPlanRow>,
  registry: Registry,
): GroupPlanRow[] {
  const out: GroupPlanRow[] = [];
  for (const role of new Set([...rows.map((r) => r.role), ...decided.keys()])) {
    const d = decided.get(role);
    if (d) {
      out.push(d);
      continue;
    }
    const mine = rows.filter((r) => r.role === role);
    const found = mine.filter((r) => r.action !== 'missing');
    const protectedRole = registry.unplacedProtected.some((u) => u.role === role);
    out.push(...(protectedRole && found.length ? found : mine));
  }
  return out;
}

const PLACEMENT: Record<RoleState, RolePlacement> = {
  configured: 'already',
  placed: 'already',
  adopt: 'recorded',
  create: 'created',
  in_use: 'in_use',
  missing: 'missing',
};

/**
 * Turns configured group names into the ids the binding protects (platform admins) or manages (console,
 * developer). Names come from deploy config only. Protected groups are found and never written; only a missing `users` group is
 * created. A writable one is created, or adopted only when nothing else depends on it. A record never changes after.
 */
export function setupGroupsApi(s: Shared): Pick<SetupRpc, 'placeRoleGroups'> {
  const { db, deps } = s;
  const run = setupRunner(s);
  return {
    placeRoleGroups: (ctx) =>
      run(
        { method: 'placeRoleGroups', delta: 'place', lease: 'setup:groups', bucket: 'group_write' },
        ctx,
        async ({ req, dry, registry, note, ref, m }): Promise<PlaceResult> => {
          // Only a person renames: a key or a system job gets today's behaviour.
          const c = ctx as { rename?: unknown; actor?: { kind?: unknown } } | null;
          const rename = c?.rename === true && c.actor?.kind === 'user';
          const plan = await planRoles(s, req, registry, { rename });
          const roles: Record<string, RolePlacement> = {};
          for (const [role, state] of Object.entries(plan.roles)) {
            roles[role] =
              state === 'adopt' && (WRITABLE_ROLES as readonly string[]).includes(role)
                ? 'adopted'
                : PLACEMENT[state];
          }
          if (!plan.record.length && !plan.create.length && !plan.rename.length)
            return { roles, dryRun: dry };
          if (dry) {
            await note();
            for (const p of plan.rename)
              await noteCall(
                db,
                'dry_run',
                { ...m, target: p.role, delta: `rename ${p.from}->${p.to}` },
                deps.now(),
                'dry_run',
              );
            return { roles, dryRun: true };
          }
          // The records below are D1 writes the request-level freeze check does not see.
          await assertNotFrozen(db, m, deps.now());
          for (const p of plan.rename) {
            await applyRename(s, req, p, { registry, m, ref });
            await noteCall(
              db,
              'end',
              { ...m, target: p.role, delta: `rename ${p.from}->${p.to}` },
              deps.now(),
              'renamed',
            );
          }
          for (const g of plan.record)
            await recordRoleGroup(db, {
              key: g.protected ? `${g.role}:${g.name}` : g.role,
              groupId: g.id,
              name: g.name,
              ref,
              at: deps.now(),
            });
          for (const g of plan.create) await createRoleGroup(s, req, g.key, g, ref);
          await invalidateHealth(db);
          return { roles, dryRun: false };
        },
      ),
  };
}
