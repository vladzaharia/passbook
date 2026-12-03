---
tags: runbook, apple, signing, apns, incident, production
confirm: true
profile: passbook-owner
env:
  D1_NAME: wallet-platform
  BASE_URL: https://passbook.mobile
---
# Signing Key Compromise

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Use when a Pass Type ID private key or certificate, or an APNs push key (`.p8`), may have leaked: a copy of `.secrets/`, a `.p12`, a Worker secret, or a tenant's upload. With a signing key an attacker can make passes that Wallet accepts as the pass type, for phishing or counterfeit tickets. The certificate stays valid until it expires, so replacing the secret is not enough: it has to be revoked at Apple.

What breaks: once a certificate is revoked, passes it signed stop validating and updating on devices until they receive a pass signed with the new one. So the order is replace, re-sign, then revoke. A revoked push key stops pushes that use it; replace it first.

## Prerequisites

- Profile `passbook-owner` defines `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `PASSBOOK_SESSION` (the `__Host-wallet_sid` cookie) and `PASSBOOK_CSRF` (the `x-csrf-token`), copied from a signed-in platform admin browser. Revoking a certificate needs a Polaris ID sign-in less than 10 minutes old, and no API key reaches that route.
- Access to the Apple Developer portal as the team's Account Holder or Admin.
- `jq` and `curl` are installed.

## Parameters

`IDENTITY_ID` is the identity row (console, Identities; or step 1). `CERT_ID` is the certificate to revoke, from step 2.

```sh name=set-params confirm=no
export IDENTITY_ID="${IDENTITY_ID:-}"
export CERT_ID="${CERT_ID:-}"
```

```sh name=api-helper confirm=no
api() { curl -fsS -K - "$@" <<CFG
header = "cookie: __Host-wallet_sid=$PASSBOOK_SESSION"
header = "x-csrf-token: $PASSBOOK_CSRF"
header = "origin: $BASE_URL"
CFG
} && : "${PASSBOOK_SESSION:?profile passbook-owner needs PASSBOOK_SESSION}" && : "${PASSBOOK_CSRF:?profile passbook-owner needs PASSBOOK_CSRF}" && api "$BASE_URL/api/v1/platform/apple/identities" | jq .
```

## 1. Find what is exposed

Lists the identities and how many active passes sit on each. `pass.im.plrs.wallet` is the legacy platform identity; per-org rows carry an `org_id`.

```sh name=identities confirm=no
npx wrangler d1 execute "$D1_NAME" --remote --command "SELECT s.id, s.org_id, s.pass_type_identifier, s.team_identifier, s.source, s.is_default, s.issuing, s.not_after, (SELECT COUNT(*) FROM passes p WHERE p.identity_id = s.id AND p.status = 'active') AS active_passes FROM signing_identities s ORDER BY s.org_id IS NOT NULL, s.pass_type_identifier"
```

## 2. Read the certificates

Newest first. The leaked one is the `active` one, or an older `superseded` one. Note its `id` as `CERT_ID` and its `certSha256` (compare with the file you know leaked).

```sh name=certificates confirm=no
: "${IDENTITY_ID:?run set-params first}" && api "$BASE_URL/api/v1/identities/$IDENTITY_ID/certificates" | jq '.items[] | {id, state, origin, certSha256, notAfter}'
```

## 3. Replace the certificate

Pick the case.

**Managed identity** (`pass.mobile.passbook.<handle>`, or the platform slot `pass.mobile.passbook`). Orders a new certificate through the provisioner; the old one becomes `superseded`. For the platform slot, revoke the old certificate by hand (step 5, second case). Wait for the run to end (a few minutes). `renew` does not work on the legacy env identity `pass.im.plrs.wallet` (`IDENTITY_NOT_ROTATABLE`); use the legacy case below.

```sh name=renew confirm="Order a new certificate for IDENTITY_ID on production?"
: "${IDENTITY_ID:?run set-params first}" && api -X POST "$BASE_URL/api/v1/identities/$IDENTITY_ID/renew" | jq '{id, kind, state}'
```

```sh name=renew-wait confirm=no
for i in $(seq 40); do api "$BASE_URL/api/v1/identity-runs?targetId=$IDENTITY_ID" | jq -e '.items[0].state | IN("succeeded","failed","cancelled")' >/dev/null && break; sleep 15; done; api "$BASE_URL/api/v1/identity-runs?targetId=$IDENTITY_ID" | jq '.items[0] | {state, errorCode}'
```

**Uploaded identity** (an org's own certificate): order a new Pass Type ID certificate in the Apple Developer portal (Certificates, Identifiers & Profiles, Identifiers, the pass type, Create Certificate), export a `.p12`, and rotate in the console: Identities, the identity, Rotate certificate (`POST /api/v1/identities/{id}/rotate`).

**Legacy `pass.im.plrs.wallet`**: [[Platform Certificate Renewal]] (new certificate, `SIGNER_PLATFORM_*` secrets, APNs binding, deploy). Do not skip its deploy step: the old secret is still live until then.

## 4. Re-sign the passes

Rebuilds every pass of the identity under the new certificate, across templates. Devices pick the new file up on their next update fetch.

```sh name=resign confirm="Re-sign every pass of IDENTITY_ID with the new certificate on production?"
: "${IDENTITY_ID:?run set-params first}" && api -X POST -H "content-type: application/json" --data "{\"cause\":\"resign\",\"identityId\":\"$IDENTITY_ID\"}" "$BASE_URL/api/v1/passes/bulk-reissue" | jq .
```

Watch the run to completion on the console Status page (a Bulk reissue run; failures count toward `PARTIAL_FAILURE`). Revoke through PassBook is refused until 7 days have passed since the renewal; revoke in the Apple developer portal when waiting is worse.

## 5. Revoke the old certificate

**Per-org managed identity.** Starts a `revoke` run that calls Apple through the provisioner. `confirm` must be the identity's pass type ID; set it first. Refuses with `IDENTITY_REISSUE_PENDING` (409) until 7 days have passed since the renewal; with `IDENTITY_PROTECTED` for the platform slots; with `IDENTITY_CERT_NOT_REVOCABLE` for a certificate that is not `superseded` or was uploaded (`origin` is `upload`); and with `IDENTITY_CONFIRM_MISMATCH` when `PASS_TYPE_ID` is wrong. Platform slots and uploaded certificates are revoked by hand, as below.

```sh name=set-confirm confirm=no
export PASS_TYPE_ID="${PASS_TYPE_ID:-}"
```

```sh name=revoke-certificate confirm="Revoke certificate CERT_ID of IDENTITY_ID at Apple? Passes it signed stop updating."
: "${IDENTITY_ID:?run set-params first}" && : "${CERT_ID:?run set-params first}" && : "${PASS_TYPE_ID:?run set-confirm first}" && api -X POST -H "content-type: application/json" --data "{\"certificateId\":\"$CERT_ID\",\"reason\":\"compromised\",\"confirm\":\"$PASS_TYPE_ID\"}" "$BASE_URL/api/v1/identities/$IDENTITY_ID/revoke-certificate" | jq '{id, kind, state}'
```

**Platform identities, uploaded certificates, and anything PassBook refuses, or when waiting is worse than the break.** Revoke by hand: Apple Developer portal, Certificates, Identifiers & Profiles, Certificates, select the leaked certificate (match the SHA-256 from step 2), Revoke. The provisioner never revokes a platform certificate. For the legacy row, then run [[Platform Identity Retire]] only if the identity is also being retired.

## 6. Push key (`.p8`) leak

A leaked push key lets an attacker send pushes to devices holding the team's passes. A push carries no content (the device refetches from PassBook), so the harm is noise and load; still replace it. Replace first, then revoke, so pushes keep flowing.

Apple Developer portal, Keys: create a key with Apple Push Notifications service enabled; the `.p8` downloads once. Then set the key and file, and upload it to any identity of the team:

```sh name=push-key-params confirm=no
export PUSH_KEY_ID="${PUSH_KEY_ID:-}"
export PUSH_KEY_FILE="${PUSH_KEY_FILE:-}"
```

```sh name=push-key-upload confirm="Replace the APNs push key of the team of IDENTITY_ID on production?"
: "${IDENTITY_ID:?run set-params first}" && : "${PUSH_KEY_ID:?run push-key-params first}" && : "${PUSH_KEY_FILE:?run push-key-params first}" && api -X PUT -H "content-type: application/json" --data "$(jq -n --arg keyId "$PUSH_KEY_ID" --rawfile p8 "$PUSH_KEY_FILE" '{keyId: $keyId, p8: $p8}')" "$BASE_URL/api/v1/identities/$IDENTITY_ID/push-key" | jq '{id, pushMethod}'
```

```sh name=apns-check confirm=no
: "${IDENTITY_ID:?run set-params first}" && api -X POST "$BASE_URL/api/v1/identities/$IDENTITY_ID/apns-check" | jq .
```

Then revoke the old key in the portal (Keys, the old key id, Revoke). A legacy identity pushes with the `APNS` mTLS binding, which is the signing certificate: revoking that certificate covers it.

## Verify

The certificate list shows the leaked one `revoked`; the new one `active`; none left `superseded` that you did not mean to keep.

```sh name=verify-certificates confirm=no
: "${IDENTITY_ID:?run set-params first}" && api "$BASE_URL/api/v1/identities/$IDENTITY_ID/certificates" | jq '.items[] | {id, state, certSha256}'
```

The identity issues, its APNs health is healthy and registrations are still present:

```sh name=verify-identity confirm=no
npx wrangler d1 execute "$D1_NAME" --remote --command "SELECT id, issuing, apns_health, (SELECT COUNT(*) FROM registrations r WHERE r.identity_id = signing_identities.id) AS registrations FROM signing_identities"
```

Then the device test: edit a pass of the identity (or send a test pass update) and confirm a phone with an installed pass receives the change. [[First Admin and Device Test]] has the steps.

## Gaps

- No tool lists which passes a certificate signed; passes record the identity, not the certificate. Re-sign covers every pass of the identity.
- Re-sign rebuilds files without pushes; a device that does not fetch keeps its old pass until its next update.
- A platform certificate (`pass.mobile.passbook`, `pass.im.plrs.wallet`) and an uploaded certificate cannot be revoked through PassBook; that step is manual in the Apple portal.
- PassBook cannot revoke sooner than 7 days after the renewal; revoking earlier is a portal action. The provisioner also allows 1 revoke per pass type in 7 days and freezes revoking after 2 in 7 days ([thaw](apple-provisioner-setup.md#thaw-revoking)).
- No tool finds which Apple keys or certificates exist but PassBook does not know about; compare the portal's list by hand.
