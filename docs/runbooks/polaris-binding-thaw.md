---
tags: runbook, polaris-id, polaris-binding, production
confirm: true
profile: passbook-polaris-binding
---
# Polaris Binding Thaw

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Platform › Polaris ID shows freezes and their state. First turn-on: [[Polaris Binding Turn On]].

Use to lift a freeze. `freeze` writes a row to `idp_freezes` and every write then answers `IDP_FROZEN`; reads continue. No RPC thaws, so the owner updates the row directly. Triggers allow only that one update, once per row. Find out why it froze before thawing (Workers Logs: `binding.breaker`, `binding.drift`, `binding.unsafe_config`).

## Prerequisites

Signed in with `npx wrangler login` (or `CLOUDFLARE_API_TOKEN` in the profile `passbook-polaris-binding`).

## 1. List open freezes

```sh name=list-freezes confirm=no
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "SELECT id, at, reason, actor FROM idp_freezes WHERE thawed_at IS NULL"
```

Set `FREEZE_IDS` to the ids you read and decided to thaw, comma separated (`3,4`).

```sh name=set-freeze-ids confirm=no
export FREEZE_IDS="${FREEZE_IDS:-}"
```

## 2. Thaw

Thaws those ids only, so a freeze raised after step 1 stays.

```sh name=thaw confirm="Thaw the freezes named by FREEZE_IDS on the polaris-binding database (writes to Polaris ID resume once none are open)?"
: "${FREEZE_IDS:?set FREEZE_IDS first}" && case "$FREEZE_IDS" in *[!0-9,]*|,*|*,) echo "FREEZE_IDS must be digits and commas" >&2; false;; *) npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "UPDATE idp_freezes SET thawed_at = $(date +%s)000 WHERE thawed_at IS NULL AND id IN ($FREEZE_IDS)";; esac
```

## 3. Verify

Lists open freezes again. Writes resume only when it returns no rows; thaw any that remain.

```sh name=verify-no-open-freezes confirm=no
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --json --command "SELECT id FROM idp_freezes WHERE thawed_at IS NULL" | jq -e '.[0].results | length == 0'
```
