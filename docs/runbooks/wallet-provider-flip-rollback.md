---
tags: runbook, wallet, rollback, production
confirm: true
profile: passbook-owner
env:
  API_URL: https://passbook.mobile
---
# Wallet Provider Flip Rollback

Owner only. Rolls a provider and mode back to `draining` and later to `dark`. Part of [[Wallet Provider Flip]]. Nothing here changes state: the draining and dark changes are PRs (one `RELEASE` cell plus one migration statement each), deployed by CI.

## 1. Read the open copies

Needs profile `passbook-owner` with `PASSBOOK_KEY`, a Platform key with `platform:read` (see [[Wallet Provider Flip]] step 1). Define the call, then set the provider and mode. Copies already in wallets keep getting voids and removals while draining; badges and offers go away. Open must reach 0 before the dark PR merges. The same number is the Wallet copies row on Platform > Wallet accounts.

```sh name=define-call confirm=no
: "${PASSBOOK_KEY:?add PASSBOOK_KEY to profile passbook-owner}" &&
pbk() { curl -sS --fail-with-body -K - -H 'content-type: application/json' "$@" <<EOF
header = "Authorization: Bearer $PASSBOOK_KEY"
EOF
}
```

```sh name=set-release confirm=no
export PROVIDER="${PROVIDER:-google}" && export MODE="${MODE:-test}"
```

```sh name=read-open-count confirm=no
: "${PROVIDER:?run set-release first}" && pbk "$API_URL/api/v1/platform/wallet-release" | jq -c --arg p "$PROVIDER" --arg m "$MODE" '.releases[] | select(.provider == $p and .mode == $m) | {provider, mode, state, instances}'
```

```text
{"provider":"google","mode":"test","state":"draining","instances":{"open":3,"retired":12}}
```

## 1b. Verify the copies are gone

Run after the voids and removals have drained. It fails while `open` is above 0, and the dark PR waits until it passes.

```sh name=verify-zero-open confirm=no
: "${PROVIDER:?run set-release first}" && pbk "$API_URL/api/v1/platform/wallet-release" | jq -e --arg p "$PROVIDER" --arg m "$MODE" '.releases[] | select(.provider == $p and .mode == $m) | .instances.open | if . == 0 then true else error("open copies: \(.)") end'
```

## 2. Wait for the deploy

Finds the deploy run of the draining or dark commit. It must end successful before you read the count again.

```sh name=deploy-runs confirm=no
gh run list --workflow deploy.yml --branch main --limit 3
```
