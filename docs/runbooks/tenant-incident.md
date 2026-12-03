---
tags: runbook, incident, tenant, audit, production
confirm: true
profile: passbook-owner
env:
  D1_NAME: wallet-platform
  BASE_URL: https://passbook.mobile
---
# Tenant Incident

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Use when an organization reports, or you suspect, a cross-tenant read, a leak of its data, a compromised org admin, a leaked key, or a stolen copy of the database. Order: record the time, scope from the audit log, contain, preserve, rotate what a copy exposes, notify, recover. Every contain step costs something; the cheapest one that stops the actor goes first, suspending the org goes last.

## Prerequisites

- Profile `passbook-owner` defines `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `PASSBOOK_SESSION` (the `__Host-wallet_sid` cookie) and `PASSBOOK_CSRF` (the `x-csrf-token` of that session), copied from a signed-in platform admin browser. A write on an admin target needs a sign-in less than 10 minutes old.
- Evidence goes outside the repo. Nothing from the exports is pasted into tickets or chat.

## Parameters

Times are milliseconds since the epoch. `INCIDENT_ID` names the evidence folder.

```sh name=set-params confirm=no
export INCIDENT_ID="${INCIDENT_ID:-}"
export ORG_ID="${ORG_ID:-}"
export ACTOR_ID="${ACTOR_ID:-}"
export WINDOW_FROM="${WINDOW_FROM:-}"
export WINDOW_TO="${WINDOW_TO:-$(($(date +%s) * 1000))}"
```

```sh name=api-helper confirm=no
api() { curl -fsS -K - "$@" <<CFG
header = "cookie: __Host-wallet_sid=$PASSBOOK_SESSION"
header = "x-csrf-token: $PASSBOOK_CSRF"
header = "origin: $BASE_URL"
CFG
} && : "${PASSBOOK_SESSION:?profile passbook-owner needs PASSBOOK_SESSION}" && : "${PASSBOOK_CSRF:?profile passbook-owner needs PASSBOOK_CSRF}" && : "${INCIDENT_ID:?run set-params first}" && umask 077 && mkdir -p "$HOME/incidents/$INCIDENT_ID" && echo "evidence folder: $HOME/incidents/$INCIDENT_ID"
```

## 1. Start the record

Take the Time Travel bookmark first. It pins the database as it is now, before containment changes it, and restoring to it is a last resort ([[D1 Time Travel Restore]]).

```sh name=bookmark confirm=no
npx wrangler d1 time-travel info "$D1_NAME" | tee "$HOME/incidents/$INCIDENT_ID/bookmark.txt"
```

## 2. Scope from the audit log

The audit API filters by `orgId`, `actorId`, `action`, `excludeAction`, `targetType`, `targetId`, `from` and `to`. Each entry carries `actorType`, `actorId`, `requestId` and `detail`. A key's writes audit as the key.

What the org's own log shows in the window:

```sh name=audit-org confirm=no
: "${ORG_ID:?run set-params first}" && : "${WINDOW_FROM:?run set-params first}" && api "$BASE_URL/api/v1/audit?orgId=$ORG_ID&from=$WINDOW_FROM&to=$WINDOW_TO&limit=200" | jq -r '.items[] | [.at, .actorType, .actorLabel, .action, .targetType, .targetId, .requestId] | @tsv'
```

Everything one actor did, across orgs (the platform log; sign-in failures are `auth.denied`):

```sh name=audit-actor confirm=no
: "${ACTOR_ID:?run set-params first}" && : "${WINDOW_FROM:?run set-params first}" && api "$BASE_URL/api/v1/audit/platform?actorId=$ACTOR_ID&from=$WINDOW_FROM&to=$WINDOW_TO&limit=200" | jq -r '.items[] | [.at, .orgId, .actorType, .action, .targetType, .targetId, .requestId] | @tsv'
```

If the output has `nextCursor`, repeat with `&cursor=<value>`; for a long window use the export in step 4.

Decide from it: who (user, key, connection, scanner or device), which orgs the actor touched, and whether any read reached another org. A read of another org's data with no `orgId` match is a platform-level bug: stop here, contain, and treat every org the actor reached as affected.

Worker logs hold what the audit log does not (errors with stable codes). Read them in the Cloudflare dashboard: Workers & Pages, the PassBook Worker, Logs, filtered to the window. Invocation logs are off, so only emitted log lines exist.

## 3. Contain

Run the steps the scope calls for, cheapest first. Each says what it stops.

A platform admin cannot be disabled here (`IDP_PLATFORM_ADMIN`, nor the break-glass account). Remove the person from the admin group in Polaris ID, then end sessions. Disable a user and end their sessions. The user cannot sign in; the Polaris ID session ends separately in Polaris ID. Ending an admin's sessions needs a fresh sign-in.

```sh name=disable-user confirm="Disable the user in ACTOR_ID on production?"
: "${ACTOR_ID:?run set-params first}" && api -X PATCH -H "content-type: application/json" --data '{"status":"disabled"}' "$BASE_URL/api/v1/users/$ACTOR_ID" | jq '{id, status}'
```

```sh name=revoke-sessions confirm="End every PassBook session of the user in ACTOR_ID on production?"
: "${ACTOR_ID:?run set-params first}" && api -X POST "$BASE_URL/api/v1/users/$ACTOR_ID/sessions/revoke" | jq .
```

Revoke an API key the audit named. The key stops at once. Set `KEY_ID` to the `actorId` of the `api_key` entries; one key at a time.

```sh name=set-key confirm=no
export KEY_ID="${KEY_ID:-}"
```

```sh name=revoke-key confirm="Revoke API key KEY_ID on production?"
: "${KEY_ID:?run set-key first}" && api -X DELETE "$BASE_URL/api/v1/api-keys/$KEY_ID" | jq .
```

Scanner or device actor: revoke it with `POST /api/v1/scanners/{id}/revoke` (console: Scanning, the scanner; the button label is unverified). A connection actor: pause the connection in the console, Connections.

Freeze Polaris ID when the actor could have changed who can sign in (groups, claims, memberships). Person-only; lifted only in Polaris ID. Stops every change PassBook makes in Polaris ID, not sign-in.

```sh name=freeze-idp confirm="Freeze the Polaris ID binding on production? Lifting it is done in Polaris ID."
api -X POST -H "content-type: application/json" --data "{\"reason\":\"tenant incident $INCIDENT_ID\"}" "$BASE_URL/api/v1/platform/idp/freeze" | jq .
```

Suspend the org only when the actor is not yet stopped. Passes of the org stop updating and its API keys stop working, including the legitimate ones; an event running tonight stops with it. Audited as `org.suspend`.

```sh name=suspend-org confirm="Suspend org ORG_ID on production? Its passes stop updating and its API keys stop working."
: "${ORG_ID:?run set-params first}" && api -X POST -H "content-type: application/json" --data '{"status":"suspended"}' "$BASE_URL/api/v1/orgs/$ORG_ID/status" | jq '{id, status}'
```

A leaked pass link (`/p/:token`): rotate it per pass with `POST /api/v1/passes/{id}/rotate-link`. Pass signing keys, Google credentials and the Polaris binding key have their own runbooks: [[Signing Key Compromise]], [[Google Key Compromise]], [[Polaris Binding Compromise]]. A leaked webhook secret: rotate it on the connection in the console with no overlap.

## 4. Preserve

The legal hold is step 7: it emails the org's admins, so it waits until containment and the notice decision.

Export before anything ages out: audit history is kept for the days of the org's plan, and Test request logs for seven days. An export is capped at 10,000 entries and 6 an hour for a person; split a long window.

```sh name=export-org-audit confirm=no
: "${ORG_ID:?run set-params first}" && api "$BASE_URL/api/v1/audit/export?orgId=$ORG_ID&from=$WINDOW_FROM&to=$WINDOW_TO" > "$HOME/incidents/$INCIDENT_ID/audit-org.csv" && wc -l "$HOME/incidents/$INCIDENT_ID/audit-org.csv"
```

```sh name=export-platform-audit confirm=no
api "$BASE_URL/api/v1/audit/platform/export?from=$WINDOW_FROM&to=$WINDOW_TO" > "$HOME/incidents/$INCIDENT_ID/audit-platform.csv" && wc -l "$HOME/incidents/$INCIDENT_ID/audit-platform.csv"
```

Save the Worker log lines of the window from the Cloudflare dashboard into the same folder.

## 5. Rotate what a copy exposes

Only for a stolen or exported copy of the database. A copy alone holds hashed session, magic-link and API-key tokens and envelope-encrypted secrets; it opens them only with the KEK, a Worker secret. Establish whether the KEK or any other secret left too.

- KEK exposed: [[KEK Rotation]], then its section "After a KEK_V1 compromise only", then [[KEK Retire]].
- Always: rotate every provider and connector secret the org stored, at its source, and make the org's admins re-issue their API keys.
- Apple signing keys, push key: [[Signing Key Compromise]]. Google: [[Google Key Compromise]].
- The CI Cloudflare token, if the copy came out through it: rotate it in Cloudflare, then in the repo secret store.

## 6. Notify

The owner decides who is told and when; contract and privacy-law deadlines may start at discovery. The notice goes to the org's admins, from PassBook, and is audited as `org.security_notice` (counts only). It needs a platform admin session less than 10 minutes old, never a key, and is limited to a few a minute. Say what happened, what data, the window, what was done, and what the org should do.

```text
Subject: Security notice for <org>

On <date> we found <what>. Between <from> and <to>, <data classes> of your
organization could be read by <actor class>. We <contained, how> at <time>.
Passes <still update / paused for N hours>. You should <rotate API keys,
check member list, reissue passes>. We will update you by <time>.
```

Write the subject and body to variables, then send. The answer counts the admins reached (`sent`) and those not (`failed`); a `failed` above zero means mail those people by hand.

```sh name=set-notice confirm=no
export NOTICE_SUBJECT="${NOTICE_SUBJECT:-}"
export NOTICE_BODY="${NOTICE_BODY:-}"
```

```sh name=send-notice confirm="Email the admins of org ORG_ID the security notice in NOTICE_SUBJECT and NOTICE_BODY?"
: "${ORG_ID:?run set-params first}" && : "${NOTICE_SUBJECT:?run set-notice first}" && : "${NOTICE_BODY:?run set-notice first}" && api -X POST -H "content-type: application/json" --data "$(jq -n --arg subject "$NOTICE_SUBJECT" --arg body "$NOTICE_BODY" '{subject: $subject, body: $body}')" "$BASE_URL/api/v1/platform/orgs/$ORG_ID/security-notice" | jq .
```

## 7. Legal hold

Place a legal hold on the org so a close or purge cannot delete evidence. Only a platform admin releases it. **Placing a hold emails every admin of the org, including one who may be compromised.** Do it only after containment, and after deciding the notice above if the actor is an org admin.

```sh name=legal-hold confirm="Place a platform legal hold on org ORG_ID on production?"
: "${ORG_ID:?run set-params first}" && api -X POST -H "content-type: application/json" --data "{\"reason\":\"tenant incident $INCIDENT_ID\"}" "$BASE_URL/api/v1/platform/orgs/$ORG_ID/retention/holds" | jq .
```

## 8. Recover

- Reactivate a suspended org once the actor is stopped:

```sh name=reactivate-org confirm="Reactivate org ORG_ID on production?"
: "${ORG_ID:?run set-params first}" && api -X POST -H "content-type: application/json" --data '{"status":"active"}' "$BASE_URL/api/v1/orgs/$ORG_ID/status" | jq '{id, status}'
```

- Wrong pass content: in the console, Templates, roll the template back to the earlier approved release. The minute cron then rebuilds the affected passes.
- Wrong data in the database: [[D1 Time Travel Restore]], last resort; it drops every write since the bookmark.
- Re-enable Polaris ID: [[Polaris Binding Thaw]] after the Polaris ID side is clean.
- Release the legal hold only when the owner closes the incident: `GET /api/v1/platform/orgs/{orgId}/retention/holds` for the id, then `POST /api/v1/platform/orgs/{orgId}/retention/holds/{holdId}/release`.

## Gaps

- Polaris ID effects with no linked user are audited as `target_type = 'idp_subject'` with a keyed 32-hex digest of the subject (label `audit.idp-subject.v1`, never rotated, or older rows stop matching). Find one by recomputing the digest in Worker code.
- The audit API has no filter by IP prefix or request id; filter by actor, action and target, and match `requestId` in the output.
- No command exports Worker logs; they are read and saved from the Cloudflare dashboard.
- No restore procedure exists for deleted R2 objects (`wallet-passes`).
