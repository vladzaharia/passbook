---
tags: runbook, polaris-id, polaris-binding, incident, production
confirm: true
profile: passbook-polaris-binding
---
# Polaris Binding Compromise

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Platform › Polaris ID has Freeze; use it first if the card is reachable. First turn-on: [[Polaris Binding Turn On]].

Use when the binding's Polaris ID API key may have leaked. On Polaris ID v2.19.3 the key is a full admin key, so treat it as identity provider compromise. Order matters: revoke first, review, then replace.

## Prerequisites

Signed in with `npx wrangler login` (or `CLOUDFLARE_API_TOKEN` in the profile `passbook-polaris-binding`).

## 1. Revoke the key (UI)

Revoke the key in Polaris ID first.

## 1b. Admin sessions while frozen (UI)

While frozen, admin session endings wait for the thaw. To end one by hand, use `POST /users/:id/sessions/revoke`. A sign-in less than 10 minutes old is needed; `PASSBOOK_SESSION` and `PASSBOOK_CSRF` come from a signed-in platform admin browser.

```sh name=end-admin-sessions confirm="End every session of the user USER_ID on passbook.mobile?"
: "${USER_ID:?set USER_ID to the user id}" && : "${PASSBOOK_SESSION:?needs PASSBOOK_SESSION}" && : "${PASSBOOK_CSRF:?needs PASSBOOK_CSRF}" && curl -fsS -X POST -K - "https://passbook.mobile/api/v1/users/$USER_ID/sessions/revoke" <<CFG
header = "cookie: __Host-wallet_sid=$PASSBOOK_SESSION"
header = "x-csrf-token: $PASSBOOK_CSRF"
header = "origin: https://passbook.mobile"
CFG
```

## 2. Find the last good call

The ledger lists the binding's own calls only; anything else came from outside it.

```sh name=last-calls confirm=no
npx wrangler d1 execute polaris-binding --config workers/polaris-binding/wrangler.jsonc --remote --command "SELECT * FROM idp_calls ORDER BY rowid DESC LIMIT 100"
```

## 3. Review the Polaris ID audit log (UI)

Since the last good `idp_calls` row, review changes to users, groups, signup tokens and OIDC clients. Remove any group membership or admin you did not add. Delete unknown signup tokens.

## 4. Create a new key and set it

Follow [[Polaris Binding Key Rotation]] from step 1. CI deploys `polaris-binding` from `main`: anyone who can redeploy it can read the key, so protect the CI token.
