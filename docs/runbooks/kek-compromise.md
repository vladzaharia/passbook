---
tags: runbook, keys, kek, compromise, production
confirm: true
profile: passbook-keys
---
# KEK Compromise

Owner only. Agents never deploy or use `--remote` (AGENTS.md).

Use when `KEK_V1` may have leaked. A rewrap ([[KEK Rotation]]) keeps every data key, so a database copy plus V1 still opens every value in that copy. This note adds `KEK_V2` and starts the reseal with it. The minute cron `keys.reseal` opens every envelope in the 25 places of `rewrap-tables.ts` (24 tables plus captured test emails). It seals each value again under a fresh data key and V2, with the same AAD. A row written while it runs is read again, never overwritten.

The reseal covers rows under V1 itself, so it does not wait for the rewrap. The rewrap still starts with V2 and is then redundant; the two may run side by side.

## Prerequisites

Profile `passbook-keys` defines `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `KEK_V1` and a new `KEK_V2` (`openssl rand -base64 32`, backed up outside Cloudflare).

## 1. Ask for the reseal

Sets `KEK_RESEAL=2`. Until V2 is deployed, Status, Key rotation, shows Reseal waiting and nothing runs.

```sh name=put-kek-reseal confirm="Set KEK_RESEAL=2 on the production Worker? Every envelope is sealed again once KEK_V2 is set."
printf %s 2 | npx wrangler secret put KEK_RESEAL
```

## 2. Set KEK_V2

New envelopes use V2 at once and the reseal starts within a minute: audit `keys.reseal_started`, log `KEK_RESEAL_STARTED`.

```sh name=put-kek-v2 confirm="Set KEK_V2 on the production Worker? New envelopes use it and the reseal starts."
: "${KEK_V2:?add it to the profile}" && printf %s "$KEK_V2" | npx wrangler secret put KEK_V2
```

## 3. Verify it finished

Status, Key rotation, shows Reseal done, with Reseal failed 0, Reseal remaining 0 and Resealed under KEK 2. The same record is in setting `keys.resealDone`, audit `keys.reseal_completed` and log `KEK_RESEAL_DONE`.

- **Unreadable rows.** A row that does not open is left as it was, logged by table and id in `KEK_RESEAL_UNREADABLE`, and Status is degraded. Delete or restore it through its module.
- **Refused writes.** A row whose write keeps failing is skipped and logged in `KEK_RESEAL_WRITE_FAILED`.
- **Failing runs.** Two failed runs in a row (`KEK_RESEAL_FAILED`) degrade Status.

Remaining counts only rows under an older KEK. A row that a Worker still running V1 wrote under V1 shows there. A row sealed under V2 with a data key made before the reseal does not show.

## 4. Sweep again

After every Worker version runs V2 and the problem rows are fixed, ask for a second sweep under the same KEK. A request is `<version>` or `<version>:<tag>`, where the tag is lowercase letters or digits, up to 16. Anything else is refused: Status shows Reseal invalid and nothing runs. Check step 3 again for `2:b`.

```sh name=put-kek-reseal-again confirm="Set KEK_RESEAL=2:b on the production Worker? Every envelope is sealed again."
printf %s 2:b | npx wrangler secret put KEK_RESEAL
```

## 5. Reissue rolling pass codes

The reseal keeps each rolling seed, and the codes derive from the seed and the master key of the version that sealed it. Seeds made under V1 are fresh seeds the attacker could rebuild. Once V2 is deployed, ask the cron `passes.rolling_reseed` to replace them in batches. It gives each pass a fresh seed on V2 and clears its replay marks. Each replaced pass is listed to its Apple devices again and pushed in the next minute's refresh, so a Wallet copy fetches a code from the new seed; the old seed's codes stop verifying at once. Each batch logs `passes.rolling_reseed`; the line `passes.rolling_reseed_done` ends the run.

```sh name=put-rolling-reseed confirm="Set ROLLING_RESEED=1 on the production Worker? Every rolling pass code made under KEK 1 is replaced."
printf %s 1 | npx wrangler secret put ROLLING_RESEED
```

Remove the secret when no seed is left under V1:

```sh name=delete-rolling-reseed confirm="Delete ROLLING_RESEED from the production Worker?"
npx wrangler secret delete ROLLING_RESEED
```

## 6. Rotate what the reseal cannot

- **Already-read secrets.** The reseal cannot protect a secret the attacker already read. Rotate it at the source:
  - links (`rotate-link`)
  - API keys
  - the APNs push key and signing certificates
  - Google and Samsung service-account keys
  - connector and webhook secrets
  - NFC tag keys: a rekey swaps K0, K2, K3 and K4 but keeps K1, so it does not rotate K1. Create a new keyset version, then rekey every tag onto it.

  Also run credential transfers.
- **MAC lookups.** The reseal does not re-key token MACs, staff PINs or evidence MACs. Run [[MAC Key Rotation]]:
  1. Set `MAC_KEY_VERSION=2` and `MAC_KEY_VERSION_PREVIOUS=1`.
  2. Wait for `TOKEN_REMAC_DONE`.
  3. Reset the staff PINs on root 1.

  Evidence made under root 1 stays open to offline guessing of its inputs. Rekeying it is deferred (`docs/design/authority-epochs.md`, 7.2).
- **Scan codes in a copy.** Each pass's scan code sits in a `pass_scan_code_seals` row, sealed with the KEK; the reseal moves the live rows to V2, but a database copy taken before it, with `KEK_V1`, opens every code in that copy. Rotate the codes of the affected passes with New code (`POST /api/v1/passes/{id}/new-code`; in the Console, the pass's New code action). The old code stops scanning and the pass is republished with the new one. There is no bulk form: it is one pass at a time, limited to 3 per pass per hour, and only for active passes. Start with the passes that are in use.
- **Tokens outside the database.** The reseal skips console cursors (`sc1.`) and live attachments, which are sealed with the KEK and never stored. Ones sealed with V1 stay valid and forgeable until V1 is removed.
- **NFC programming sessions.** It skips the session envelopes (`nfc_tag_programs.sess_*`), which expire within minutes.
- **Copies outside the database.** It does not touch backups, exports or logs taken before it finished.

### Root 1 labels

Every label outside `ROTATABLE_LABELS` in `src/worker/platform/crypto.ts` derives from root 1, whatever `MAC_KEY_VERSION` says. Changing a label's name (for example `.v1` to `.v2`) derives a new key, so stored values made under the old name stop matching and are not recomputed. Labels marked "explicit version" take the key version stored with the row or print, not the label's default root.

| Labels | Changing the name does |
| --- | --- |
| `pass-credential-tombstone-v1`, `retention-receipt.v1`, `retention-receipt-anchor.v1`, `scan-retention-pass-ref.v1`, `scan-retention-event-digest.v1`, `scan-retention-snapshot.v1`, `scan-retention-proof.v1`, `scan-retention-checkpoint.v1`, `scan-retention-purge.v1`, `scan-retention-seal.v1`, `scan-action-reference.v1`, `scan-pass-personalization.v1`, `scan-pass-json.v1` | Retained evidence stops verifying: tombstones, retention receipts, proofs, checkpoints, purge records and seals, action references and personalization proofs fail closed. |
| `connection.webhook.item-ref.v1`, `connection.webhook.event-ref.v1`, `connection.webhook.legacy-duplicate.v1`, `connection.webhook.legacy-cleanup.v1`, `connection.webhook-secret-fp.v1`, `connection-probe-token.v1` | Webhook item and event references, duplicate and cleanup keys, secret fingerprints and probe tokens no longer match stored values; a pasted secret is no longer recognized as already used. |
| `scan-history-title.v1`, `scan-history-scanner-name.v1`, `scan-history-action-label.v1` | Scan history values no longer match their earlier projections. |
| `scan-roster.v1`, `scan-live-attachment-binding.v1`, `kiosk-roster-cursor.v1` | Issued roster stamps, live attachment bindings and kiosk roster cursors stop verifying; devices fetch new ones. |
| `scan-pin-tag.v1` | Staff PIN tags stop matching; reset the PINs. |
| `badge-setup:v1`, `pass-rolling-master.v1`, `pass-print-code-v2`, `pass-print-ref-v2`, `pass-print-global-v2` (explicit version) | Badge setup links, rolling pass codes and printed codes stop verifying under every key version. Rolling seeds need `passes.rolling_reseed`, prints a reprint. |
| `join-attach-lookup-v1`, `join.device.v1`, `device-pass-auth.v1` | Attach lookup digits change for transfers in flight, join device cookies stop matching their ledger rows, device pass tokens stop verifying until the pass is rebuilt. |
| `apple-push-token.v1`, `device-pass-push-token.v1` | Stored push token digests no longer match a device's token until it registers again. |
| `holder-suppression.v1`, `unsubscribe-link.v1`, `counter.pass-email.v1` | Holder suppressions and platform and org suppression keys no longer find their rows, so suppressed mailboxes are mailed again; issued unsubscribe links stop verifying. |
| `data-request.subject.v1`, `data-request.pass.v1`, `data-request.fence.v1` | Duplicate detection, pass references and owner fences no longer match open data requests. |
| `guest-code.v1`, `kiosk-lookup.v1` | Stored guest code and kiosk lookup digests are not found. |
| `nfc-tag-ref-v1`, `nfc-tag-write-ref-v1`, `nfc-tag-write-ref-hash-v1`, `nfc-idem.v1` | Stored tag references stop resolving, links already written to tags carry refs that no longer resolve, and keyset retries no longer match their stored request hash. |
| `audit.idp-subject.v1`, `audit.user-email.v1` | New audit digests differ from earlier ones for the same subject or email. |
| `webhook.cursor.v1`, `webhook.cursor.v2` | Feed cursors stop opening; consumers restart the feed. |
| `developer-preview.v1`, `org-export-link.v1`, `cli-user-code.v1`, `cli-token.v1` | Preview links, org export links, pending CLI sign-in codes and CLI tokens stop verifying; issue new ones. |
| `kiosk-host-notice.v1`, `counter.sign-in-discover.v2`, `counter.magic-email.v1`, `counter.magic-ip.v1`, `counter.oidc-sub.v1`, `counter.magic-fail.v1`, `counter.magic-fail-addr.v1` | Rate-limit buckets reset. Nothing else is lost. |

## 7. Remove V1

Run steps 3, 4 and 6 of [[KEK Rotation]] (escrow `MAC_ROOT_V1`, check it, dry-run), then [[KEK Retire]]. Do this as soon as step 3 reports failed 0.
