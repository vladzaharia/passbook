---
tags: runbook, d1, restore, disaster-recovery, production
confirm: true
profile: passbook-owner
---
# D1 Time Travel Restore

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Last resort. D1 Time Travel keeps 30 days. A restore drops every write since the bookmark, including Wallet registrations, scans and the tombstones that keep retired pass ids and credentials from being reused. Never use it to undo a deploy: roll forward ([[Rollback]]).

Treat a restore as a rotation event for tokens:

- A restore to a point before migration 0065 brings plain Apple device tokens back, and a restore before 0059 brings working pass links back. Rotate in bulk afterwards.
- A restore to before 0065 must stop at 0069 and run the `tokens.seal` cron from commit `bfd64602` to zero before 0070.
- Every `.pkpass` object in R2 carries the device token that was current at its version.

## Prerequisites

Profile `passbook-owner` defines `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Stop traffic that writes first if you can (suspend deploys, tell admins).

## Parameters

Set `BOOKMARK` to the bookmark you recorded (deploys log one in `.wrangler/d1-bookmarks.log`), or `RESTORE_TIMESTAMP` to an RFC3339 time within 30 days. Use one.

```sh name=set-params confirm=no
export BOOKMARK="${BOOKMARK:-}"
export RESTORE_TIMESTAMP="${RESTORE_TIMESTAMP:-}"
```

## 1. Export revocations and deletions made after the bookmark

A restore drops the audit log rows written after the bookmark, and with them the record of every revocation and deletion made since (a revoked API key, a removed user, a deleted pass). Export them from the live database first, while it still holds them. `SINCE_MS` is the bookmark time in epoch milliseconds (the `at` column is integer ms); for `RESTORE_TIMESTAMP`, convert it.

```sh name=set-since confirm=no
export SINCE_MS="${SINCE_MS:-}"
export EXPORT_FILE="${EXPORT_FILE:-.wrangler/restore-replay-$(date +%Y%m%d%H%M%S).json}"
```

```sh name=export-audit confirm=no
: "${SINCE_MS:?set SINCE_MS (epoch ms of the bookmark)}" && mkdir -p .wrangler && npx wrangler d1 execute wallet-platform --remote --json --command "SELECT id, at, org_id, actor_type, actor_id, action, target_type, target_id FROM audit_log WHERE at > $SINCE_MS AND (action LIKE '%revoke%' OR action LIKE '%delete%' OR action LIKE '%remove%' OR action LIKE '%erase%' OR action LIKE '%void%' OR action LIKE '%suspend%' OR action LIKE '%disable%') ORDER BY at" > "$EXPORT_FILE" && wc -c "$EXPORT_FILE"
```

The file names targets, not secrets. Do not restore until it is saved.

## 2. Record where the database is now

Wrangler's restore prints the previous bookmark, which lets you undo the restore.

```sh name=time-travel-now confirm=no
npx wrangler d1 time-travel info wallet-platform
```

## 3. Look up the bookmark for a timestamp

Skip when you already have `BOOKMARK`.

```sh name=time-travel-at confirm=no
: "${RESTORE_TIMESTAMP:?set RESTORE_TIMESTAMP or BOOKMARK}" && npx wrangler d1 time-travel info wallet-platform --timestamp "$RESTORE_TIMESTAMP"
```

## 4. Restore

```sh name=time-travel-restore confirm="Restore the production wallet-platform database to BOOKMARK? Every write since is lost."
: "${BOOKMARK:?set BOOKMARK first}" && npx wrangler d1 time-travel restore wallet-platform --bookmark "$BOOKMARK"
```

## 5. Re-apply revocations and deletions

Everything in the export is live again in the restored database. Re-apply each one through the admin UI or API before reopening traffic: revoke the keys, sessions and credentials, remove the users and memberships, delete the passes and holders again.

```sh name=list-replay confirm=no
: "${EXPORT_FILE:?run set-since first}" && node -e "const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[0].results;for(const x of r)console.log(new Date(x.at).toISOString(),x.org_id||'-',x.action,x.target_type||'-',x.target_id||'-')" "$EXPORT_FILE"
```

## 6. After the restore

- Rotate links and device tokens if the restore point is before 0065.
- Reconcile Wallet registrations and scans made since the bookmark.
- Open Status and confirm every component.
