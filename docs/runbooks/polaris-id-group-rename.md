---
tags: runbook, polaris-id, auth, production
confirm: true
---
# Polaris ID Group Rename

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Platform › Polaris ID › Set up now renames these groups in place when a signed-in platform admin applies it. A rename Set up cannot do (used by another app, synced from LDAP, not safe to rename) records nothing and stops the Groups step: clear the cause in Polaris ID, or rename the group there by hand, then run Set up again. The steps below apply when you rename by hand, or when sign-in does not accept both names. Set up sees only other apps that restrict by group; an app that reads the group name from the token is invisible to it, so check such apps before renaming.

Optional. Set up works with the current names: the binding's `GROUPS` lists each role's names (`wallet_admins` and `passbook_platform_admins`, `wallet_users` and `passbook_users`, console `passbook_console`) and the registry accepts aliases, so a rename is only for tidiness. Do it if you want one name per role.

Use to rename the Polaris ID groups `wallet_admins` to `passbook_platform_admins`, `wallet_org_admins` to `passbook_console`, and `wallet_users` to `passbook_users`. Each `OIDC_*_GROUP` var takes a comma list of exact names, and every name in a var grants that var's role only, so the rename is three steps across two deploys. Ids and members stay when a group is renamed.

## Prerequisites

- Polaris ID admin access.
- A clean checkout on `main`.

## 1. Deploy with both names

Edit `wrangler.jsonc` (`wrangler.jsonc` already ships this):

- `OIDC_PLATFORM_ADMIN_GROUP`: `wallet_admins,passbook_platform_admins`
- `OIDC_ADMIN_GROUP`: `wallet_org_admins,passbook_console`
- `OIDC_USER_GROUP`: `wallet_users,passbook_users`

Commit, then [[Deploy]] (or let CI do it).

## 2. Rename in Polaris ID

Rename the three groups in Polaris ID and keep the PassBook client's allowed groups in step.

## 3. Deploy the new names only

Drop the old names from the three vars in `wrangler.jsonc`, commit, then [[Deploy]]. A near miss (a claim that differs from a configured name only by case or punctuation) grants nothing and logs `auth.oidc_group_near_miss`.

## 4. A group recorded under its old name

Only for a protected group Set up recorded under its old name before this change; Set up shows it as Already linked and never renames it. The binding keeps its D1 record and refuses writes on a name mismatch (`group_name_mismatch`). Look at the records:

```sh name=list-protected-records confirm=no
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "SELECT key, name, state, group_id FROM idp_groups WHERE kind = 'role'"
```

There is no manual recovery yet: records are append-only and a record keeps its `group_id`, which is unique, so the renamed group cannot be recorded again under its new name. Fixing it needs a binding schema change; ask for it before renaming such a group by hand.

## Verify

Platform, Polaris ID in the admin console shows the group lists. Sign in as a member of each group.
