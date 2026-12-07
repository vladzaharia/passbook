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
- Scan codes: each pass's digest (`passes.scan_code`) and its sealed copy (`pass_scan_code_seals`) are rows of the same database, so a restore returns both as of the bookmark and they stay consistent with the pass. A copy of the database with the KEK opens the sealed codes in it, so after rotating the KEK ([[KEK Compromise]]) rotate the codes of the affected passes with New code (`POST /api/v1/passes/{id}/new-code`; in the Console, the pass's New code action). It works one pass at a time; there is no bulk form.
- Every `.pkpass` object in R2 carries the device token that was current at its version.

## Prerequisites

Profile `passbook-owner` defines `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Stop traffic that writes first if you can (suspend deploys, tell admins).

## Parameters

Set `BOOKMARK` to the bookmark you recorded (each deploy run lists one in its run summary, "D1 bookmark before migrations", or `.wrangler/d1-bookmarks.log` after a local deploy), or `RESTORE_TIMESTAMP` to an RFC3339 time within 30 days. Use one. With `BOOKMARK` also set `SINCE_MS` to the epoch milliseconds of the time the bookmark was taken (the time shown beside the bookmark); with `RESTORE_TIMESTAMP` the next block derives it.

```sh name=set-params confirm=no
export BOOKMARK="${BOOKMARK:-}"
export RESTORE_TIMESTAMP="${RESTORE_TIMESTAMP:-}"
export SINCE_MS="${SINCE_MS:-}"
```

```sh name=derive-since confirm=no
if [ -z "$SINCE_MS" ] && [ -n "$RESTORE_TIMESTAMP" ]; then export SINCE_MS="$(node -e "const t=Date.parse(process.argv[1]);if(Number.isNaN(t))process.exit(1);console.log(t)" "$RESTORE_TIMESTAMP")"; fi; : "${SINCE_MS:?set SINCE_MS (epoch ms of the bookmark) or RESTORE_TIMESTAMP}" && case "$SINCE_MS" in *[!0-9]*) echo "SINCE_MS must be digits only" >&2; exit 1;; esac && echo "SINCE_MS=$SINCE_MS"
```

## 1. Export every audit row made after the bookmark

A restore drops the audit log rows written after the bookmark, and with them the record of every revocation, deletion, rotation and transfer made since. Export all of them from the live database first, while it still holds them, with `detail`. There is no action filter: a filter by name misses actions (`api_key.retire`, `auth.sign_out`, `scanner.unpair`, `pass.rotate_link`, `org_membership.roles`, `org.close` and more), so you classify the rows in step 5 instead.

Writes between this export and the restore are not in the file. Stop writers first. If anything ran meanwhile, run `export-audit` again right before step 4 and use that file.

```sh name=set-export-file confirm=no
export EXPORT_FILE="${EXPORT_FILE:-.wrangler/restore-replay-$(date +%Y%m%d%H%M%S).json}"
```

```sh name=export-audit confirm=no
: "${SINCE_MS:?run derive-since first}" && mkdir -p .wrangler && npx wrangler d1 execute wallet-platform --remote --json --command "SELECT id, at, org_id, actor_type, actor_id, action, target_type, target_id, detail FROM audit_log WHERE at > $SINCE_MS ORDER BY at" > "$EXPORT_FILE" && wc -c "$EXPORT_FILE"
```

The file names targets and may carry detail such as roles and reasons, never secrets. Keep it private. Do not restore until it is saved.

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

## 5. Re-apply and rotate again

Everything in the export is live again in the restored database. List the rows, then handle each in the group it belongs to before reopening traffic.

```sh name=list-replay confirm=no
: "${EXPORT_FILE:?run set-export-file first}" && node -e "const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'))[0].results;for(const x of r)console.log(new Date(x.at).toISOString(),x.org_id||'-',x.action,x.target_type||'-',x.target_id||'-')" "$EXPORT_FILE"
```

Re-apply (each is a state that was removed and is back): revoke or retire the keys, sessions and credentials, remove users and memberships, delete the passes and holders, unpair scanners and kiosks, sign out devices, unlink connections, close orgs, and set roles and plans back to the exported values.

Rotate again and notify (the old value is live again and the new one is lost): API keys, webhook secrets, pass, bundle and join links, guest codes, SCIM and tag keys, identity rotations, staff PIN resets and badge unlinks, and completed pass transfers. Rotate each once more, then tell the owners of the new value. A transfer is repeated by the holder.

An action in the export that fits neither group: treat it as re-apply, and add it to this list.

## 6. After the restore

- Rotate links and device tokens if the restore point is before 0065.
- Reconcile Wallet registrations and scans made since the bookmark.
- Open Status and confirm every component.
