---
tags: runbook, polaris-id, polaris-binding, incident, production
confirm: true
profile: passbook-polaris-binding
env:
  DB_NAME: wallet-platform
  BASE_URL: https://passbook.mobile
---
# Polaris Binding Compromise

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Platform › Polaris ID has Freeze; use it first if the card is reachable. First turn-on: [[Polaris Binding Turn On]].

Use when the binding's Polaris ID API key may have leaked. On Polaris ID v2.19.3 the key is a full admin key, so treat it as identity provider compromise. Order matters: freeze and revoke first, end sessions and credentials, review, thaw, then rotate SCIM.

## Prerequisites

Signed in with `npx wrangler login` (or `CLOUDFLARE_API_TOKEN` in the profile `passbook-polaris-binding`). The profile also defines `PASSBOOK_SESSION` (the `__Host-wallet_sid` cookie) and `PASSBOOK_CSRF` (the `x-csrf-token` of that session), copied from a platform admin browser signed in with Polaris ID less than 10 minutes ago. Steps marked **owner-run** use `--remote` or a Worker secret: the owner runs them, never an agent.

## 1. Revoke the key (UI)

Revoke the key in Polaris ID first.

## 2. Freeze the binding

Stops every Polaris ID write from PassBook while you work (`IDP_FROZEN`); reads continue. Needs the Polaris ID sign-in above.

```sh name=api-helper confirm=no
api() { curl -fsS -K - "$@" <<CFG
header = "cookie: __Host-wallet_sid=$PASSBOOK_SESSION"
header = "x-csrf-token: $PASSBOOK_CSRF"
header = "origin: $BASE_URL"
CFG
} && : "${PASSBOOK_SESSION:?add PASSBOOK_SESSION to the profile}" && : "${PASSBOOK_CSRF:?add PASSBOOK_CSRF to the profile}" && echo ready
```

```sh name=freeze-api confirm="Freeze every Polaris ID write from PassBook on production?"
api -X POST -H "content-type: application/json" --data '{"reason":"binding key compromise"}' "$BASE_URL/api/v1/platform/idp/freeze" | jq .
```

**Owner-run**, when the console is unreachable: the same freeze written straight to the binding database.

```sh name=freeze-d1 confirm="Insert an open freeze row into the production polaris-binding database?"
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "INSERT INTO idp_freezes (at, reason, actor) VALUES ($(date +%s)000, 'binding key compromise', 'owner')"
```

While frozen, admin session endings wait for the thaw; end one by hand with the End sessions step.

Lift it later with [[Polaris Binding Thaw]].

## 3. Find the last good call

The ledger lists the binding's own calls only; anything else came from outside it.

**Owner-run** (`--remote`):

```sh name=last-calls confirm=no
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "SELECT * FROM idp_calls ORDER BY rowid DESC LIMIT 100"
```

## 4. Review the Polaris ID audit log (UI)

Since the last good `idp_calls` row, review changes to users, groups, signup tokens and OIDC clients. Remove any group membership or admin you did not add. Delete unknown signup tokens.

Group names too. The binding renames `wallet_admins`, `wallet_users` and `wallet_org_admins` to their `passbook_*` names (a name-only PUT). It records the name it gave each group in `idp_groups`, and each Set up groups run in the ledger. A role group in Polaris ID whose name differs from its row in `idp_groups` was renamed from outside (health also reports `group_name_mismatch`): rename it back, because sign-in roles go by name (the three `OIDC_*_GROUP` vars). Both commands are **owner-run** (`--remote`) and read-only.

The names PassBook holds for each role group:

```sh name=role-group-names confirm=no
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "SELECT key, group_id, name, ref, created_at FROM idp_groups WHERE kind = 'role' AND state = 'live' ORDER BY created_at"
```

When Set up placed or renamed groups and who ran it; match `caller` to `idp_groups.ref`:

```sh name=place-role-groups-calls confirm=no
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "SELECT at, phase, method, target, delta, status, actor, caller FROM idp_calls WHERE method = 'placeRoleGroups' ORDER BY id DESC LIMIT 100"
```

## 5. List platform-admin sign-ins in the window

Set `WINDOW_FROM` to the last good call from step 3, in milliseconds since the epoch. A sign-in whose roles include `admin` that you do not recognise means the identity provider was used against PassBook.

```sh name=set-window confirm=no
export WINDOW_FROM="${WINDOW_FROM:-}"
export WINDOW_TO="${WINDOW_TO:-$(($(date +%s) * 1000))}"
```

```sh name=admin-sign-ins confirm=no
: "${WINDOW_FROM:?run set-window first}" && api "$BASE_URL/api/v1/audit/platform?action=auth.sign_in&from=$WINDOW_FROM&to=$WINDOW_TO&limit=200" | jq -r '.items[] | select(.detail.roles // [] | index("admin")) | [.at, .actorId, .detail.amr, .requestId] | @tsv'
```

If the output has `nextCursor`, repeat with `&cursor=<value>`.

## 6. End sessions

End the sessions of one user, by their PassBook user id (from step 5). Ending a platform admin's sessions needs the fresh sign-in above.

```sh name=set-actor confirm=no
export ACTOR_ID="${ACTOR_ID:-}"
```

```sh name=revoke-user-sessions confirm="End every PassBook session of the user in ACTOR_ID on production?"
: "${ACTOR_ID:?run set-actor first}" && api -X POST "$BASE_URL/api/v1/users/$ACTOR_ID/sessions/revoke" | jq .
```

To start from a Polaris ID subject (the `sub` claim), look the user up first. **Owner-run**:

```sh name=user-of-subject confirm=no
: "${SUBJECT:?set SUBJECT to the Polaris ID subject}" && [[ "$SUBJECT" =~ ^[A-Za-z0-9._:-]+$ ]] && npx wrangler d1 execute "$DB_NAME" --remote --json --command "SELECT user_id FROM auth_identities WHERE provider = 'pocketid' AND subject = '$SUBJECT'"
```

**Owner-run**, when every session is suspect: end all of them. Everyone, including you, signs in again.

```sh name=revoke-all-sessions confirm="End every PassBook session for every user on production?"
npx wrangler d1 execute "$DB_NAME" --remote --command "UPDATE sessions SET revoked_at = $(date +%s)000 WHERE revoked_at IS NULL"
```

## 7. Revoke credentials minted in the window

Ending sessions does not end keys. A platform admin session made through the compromised identity provider could have created API keys, Platform keys or CLI test keys. List them from the audit log, then revoke each one you do not recognise.

```sh name=minted-credentials confirm=no
: "${WINDOW_FROM:?run set-window first}" && for A in api_key.create api_key.rotate cli_session.approved cli_token.issued; do api "$BASE_URL/api/v1/audit/platform?action=$A&from=$WINDOW_FROM&to=$WINDOW_TO&limit=200" | jq -r '.items[] | [.at, .action, .actorId, .targetId, .requestId] | @tsv'; done
```

If an output has `nextCursor`, repeat with `&cursor=<value>`.

```sh name=revoke-key confirm="Revoke the API key in KEY_ID on production?"
: "${KEY_ID:?set KEY_ID to the key id}" && api -X DELETE "$BASE_URL/api/v1/api-keys/$KEY_ID?orgId=${KEY_ORG_ID:-null}" | jq .
```

`KEY_ORG_ID` is the key's organization id, or leave it unset for a Platform key. To end every CLI test key at once (kill switch, needs a recent Polaris ID sign-in; add `userId` or `orgId` to the body to narrow it):

```sh name=revoke-cli-tokens confirm="End every CLI token on production?"
api -X POST -H "content-type: application/json" --data '{}' "$BASE_URL/api/v1/platform/cli-tokens/revoke" | jq .
```

## 8. Check the admin pin

`OIDC_PLATFORM_ADMIN_SUBJECTS` limits platform admin to named subjects, so a forged group membership alone does not make an admin. Platform › Polaris ID shows how many subjects are pinned (a count only); the same number is `oidc.platformAdminPinned` in the platform settings read. Zero means group membership alone grants admin: set it with [[Polaris ID Pin Platform Admins]] before you thaw.

```sh name=pin-count confirm=no
api "$BASE_URL/api/v1/platform/settings" | jq '.oidc.platformAdminPinned'
```

Also review who is in the admin group in Polaris ID and remove anyone unexpected, then end their sessions (step 6).

## 9. Create a new key and set it

Follow [[Polaris Binding Key Rotation]] from step 1. CI deploys `polaris-binding` from `main`: anyone who can redeploy it can read the key, so protect the CI token.

## 10. Thaw

Only after steps 1 to 9: [[Polaris Binding Thaw]]. The SCIM rotation in step 11 writes to Polaris ID, so it waits until the thaw.

## 11. Rotate the SCIM credentials

A leaked Polaris ID key can read the SCIM token the binding holds. Inbound SCIM effects are already off while the binding is frozen. Replace the D1 token first: Polaris ID gets the new one, then PassBook switches. Without `dryRun` set to false this is a dry run. The answer is `202` with an operation (`idp.scim_rotate`): read its outcome at `GET /api/v1/operations/{id}` (the `location` header) and confirm `status` is `succeeded`.

```sh name=rotate-scim-d1-token confirm="Replace the SCIM D1 token on production (Polaris ID gets the new one first)?"
api -X POST -H "content-type: application/json" --data '{"dryRun":false}' "$BASE_URL/api/v1/platform/idp/scim-token/rotate" | jq .
```

```sh name=scim-rotate-outcome confirm=no
: "${SCIM_OP:?set SCIM_OP to the operation id}" && api "$BASE_URL/api/v1/operations/$SCIM_OP" | jq '{status, step, text}'
```

**Owner-run**: replace the `SCIM_BEARER_TOKEN` Worker secret with a fresh random value, so the old one is dead if the D1 token is ever cleared. The value never leaves the pipe.

```sh name=rotate-scim-secret confirm="Replace SCIM_BEARER_TOKEN on the production PassBook Worker?"
openssl rand -hex 32 | npx wrangler secret put SCIM_BEARER_TOKEN
```
