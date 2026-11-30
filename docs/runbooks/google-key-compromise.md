---
tags: runbook, google, wallet, incident, production
confirm: true
profile: passbook-owner
env:
  D1_NAME: wallet-platform
  BASE_URL: https://passbook.mobile
---
# Google Key Compromise

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Use when a Google Wallet service-account key may have leaked. Two cases: the platform key (PassBook's own service account, used by every managed or shared org) and a tenant's own key (an org that brought its issuer). With a key an attacker can create and change Google Wallet objects and classes under the issuer, and can read none of PassBook's data. Replace the key first, then delete the leaked one at Google; deleting it first stops Google passes from updating.

Routine rotation is [[Google Wallet Key Rotation]]. This runbook is for a key you must treat as burned.

## Prerequisites

- Profile `passbook-owner` defines `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `PASSBOOK_SESSION` (the `__Host-wallet_sid` cookie) and `PASSBOOK_CSRF` (the `x-csrf-token`). Platform writes need a Polaris ID sign-in less than 10 minutes old.
- `gcloud` signed in with a role that manages the service account's keys (platform case).
- `jq` and `curl` are installed.

## Parameters

`WALLET_SERVICE_ACCOUNT` is the service-account email. `CREDENTIAL_ID` is the platform credential row (from step 1). `LEAKED_KEY_ID` is the Google key id to delete. For a tenant, `ORG_ID`, `ORG_CREDENTIAL_ID` and `EXPECTED_REVISION` come from step 1b.

```sh name=set-params confirm=no
export WALLET_SERVICE_ACCOUNT="${WALLET_SERVICE_ACCOUNT:-}"
export CREDENTIAL_ID="${CREDENTIAL_ID:-}"
export LEAKED_KEY_ID="${LEAKED_KEY_ID:-}"
export ORG_ID="${ORG_ID:-}"
export ORG_CREDENTIAL_ID="${ORG_CREDENTIAL_ID:-}"
export EXPECTED_REVISION="${EXPECTED_REVISION:-}"
```

```sh name=api-helper confirm=no
api() { curl -fsS -K - "$@" <<CFG
header = "cookie: __Host-wallet_sid=$PASSBOOK_SESSION"
header = "x-csrf-token: $PASSBOOK_CSRF"
header = "origin: $BASE_URL"
CFG
} && : "${PASSBOOK_SESSION:?profile passbook-owner needs PASSBOOK_SESSION}" && : "${PASSBOOK_CSRF:?profile passbook-owner needs PASSBOOK_CSRF}" && api "$BASE_URL/api/v1/platform/wallet-credentials" | jq .
```

## 1. Find the credential

Platform: the output of `api-helper` lists the credential. Note its `id` as `CREDENTIAL_ID`.

Tenant (1b): the org's credential and its revision.

```sh name=org-credentials confirm=no
: "${ORG_ID:?run set-params first}" && api "$BASE_URL/api/v1/orgs/$ORG_ID/wallet-credentials" | jq .
```

## 2. Platform key

Path A, the leak is not yet in use or PassBook can still sign in with the current key. PassBook creates a new key through Google IAM with the current key, stores it and keeps the old one for a day.

```sh name=rotate-key confirm="Rotate the platform Google Wallet service-account key on production?"
: "${CREDENTIAL_ID:?run set-params first}" && api -X POST "$BASE_URL/api/v1/platform/wallet-credentials/$CREDENTIAL_ID/rotate-key" | jq .
```

```sh name=rotate-wait confirm=no
: "${CREDENTIAL_ID:?run set-params first}" && for i in $(seq 40); do api "$BASE_URL/api/v1/identity-runs?targetId=$CREDENTIAL_ID" | jq -e '.items[0].state | IN("succeeded","failed","cancelled")' >/dev/null && break; sleep 15; done; api "$BASE_URL/api/v1/identity-runs?targetId=$CREDENTIAL_ID" | jq '.items[0] | {state, errorCode}'
```

`rotate-key` returns a run id and works in the background. Wait for the run to succeed (state `succeeded`; `failed` means go to path B), then check, and only then delete the leaked key at Google; do not wait the day.

```sh name=check-platform confirm=no
: "${CREDENTIAL_ID:?run set-params first}" && api -X POST "$BASE_URL/api/v1/platform/wallet-credentials/$CREDENTIAL_ID/check" | jq .
```

The check is queued and returns a `checkId`. Read its result until `status` is `succeeded`, before deleting the leaked key:

```sh name=check-platform-result norun
api "$BASE_URL/api/v1/platform/wallet-credentials/$CREDENTIAL_ID/checks/$CHECK_ID" | jq .
```

```sh name=list-keys confirm=no
: "${WALLET_SERVICE_ACCOUNT:?run set-params first}" && gcloud iam service-accounts keys list --iam-account="$WALLET_SERVICE_ACCOUNT"
```

```sh name=delete-leaked-key confirm="Delete Google key LEAKED_KEY_ID of the service account on production?"
: "${WALLET_SERVICE_ACCOUNT:?run set-params first}" && : "${LEAKED_KEY_ID:?run set-params first}" && gcloud iam service-accounts keys delete "$LEAKED_KEY_ID" --iam-account="$WALLET_SERVICE_ACCOUNT"
```

Path B, the leaked key is already in use, or `rotate-key` fails. Create a new key by hand, upload it, check it, then delete the leaked one. Save the key file outside the repo and remove it after the upload.

```sh name=create-key confirm="Create a new Google key for the service account on production?"
: "${WALLET_SERVICE_ACCOUNT:?run set-params first}" && umask 077 && gcloud iam service-accounts keys create "$HOME/wallet-new-key.json" --iam-account="$WALLET_SERVICE_ACCOUNT"
```

Upload it as the platform credential: console, Platform, Wallet accounts, Google Wallet credentials (`PUT /api/v1/platform/wallet-credentials`). Then run `check-platform` and `delete-leaked-key`, and remove the file:

```sh name=remove-key-file confirm=no
rm -f "$HOME/wallet-new-key.json"
```

The daily inventory raises `wallet.key_unknown` for a key PassBook did not create or for more than two keys. After path B expect that alert once; it never deletes a key. Clear it by deleting the extra keys.

## 3. Tenant's own key

The tenant's service account lives in the tenant's Google Cloud project, so only the tenant can delete or create its keys. Tell them to create a new key and delete the leaked one in Google Cloud, IAM and Admin, Service accounts, Keys. Then an admin of the org stores the new credential in the console: the org, Wallet accounts, Google Wallet credentials (`PUT /api/v1/orgs/{orgId}/wallet-credentials`, with the current revision). Check it:

```sh name=check-org confirm=no
: "${ORG_ID:?run set-params first}" && : "${ORG_CREDENTIAL_ID:?run set-params first}" && api -X POST "$BASE_URL/api/v1/orgs/$ORG_ID/wallet-credentials/$ORG_CREDENTIAL_ID/check" | jq .
```

The check is queued too: read `GET /api/v1/orgs/{orgId}/wallet-credentials/{id}/checks/{checkId}` for its result.

If the tenant cannot replace it now, revoke the credential so nothing signs with a burned key; Google passes of the org stop updating until a new one is stored.

```sh name=revoke-org-credential confirm="Revoke Google credential ORG_CREDENTIAL_ID of org ORG_ID on production? Its Google passes stop updating."
: "${ORG_ID:?run set-params first}" && : "${ORG_CREDENTIAL_ID:?run set-params first}" && : "${EXPECTED_REVISION:?run set-params first}" && api -X POST -H "content-type: application/json" --data "{\"expectedRevision\":$EXPECTED_REVISION}" "$BASE_URL/api/v1/orgs/$ORG_ID/wallet-credentials/$ORG_CREDENTIAL_ID/revoke" | jq .
```

## 4. Re-verify

- The check routes return healthy for every credential touched.
- Save a pass to Google Wallet from a test pass and change it; the phone shows the change ([[First Admin and Device Test]]).
- `gcloud iam service-accounts keys list` shows only the keys PassBook created, at most two.

```sh name=verify-keys confirm=no
: "${WALLET_SERVICE_ACCOUNT:?run set-params first}" && gcloud iam service-accounts keys list --iam-account="$WALLET_SERVICE_ACCOUNT"
```

## 5. Find misuse

In the Google Cloud console for the service account's project: Logs Explorer, filter the service account's email as principal, window from the earliest possible leak (key creation time in `keys list`) to now. Look for Wallet API calls, or IAM key creation, from addresses or at times PassBook does not run. In the Google Pay and Wallet Console, check the issuer's classes and objects for ones PassBook did not create. Record findings in the incident record ([[Tenant Incident]]).

## Gaps

- No PassBook-side ledger of Google API calls exists (Apple's is `GET /api/v1/platform/apple-calls`); misuse is found only in Google Cloud logs and the Wallet console, by hand.
- No command replaces a platform key by upload; step 2 path B uses the console.
- A tenant's key can only be deleted by the tenant; PassBook can only revoke its stored copy.
- Google objects created by an attacker are removed by hand in the Google Pay and Wallet Console.
