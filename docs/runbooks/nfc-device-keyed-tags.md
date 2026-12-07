---
tags: runbook, nfc, incident, scanning
confirm: true
---
# NFC Device Keyed Tags

Use when a paired device that keyed NFC tags (a `key` job on a page keyset) is lost, stolen or compromised. A device that keyed a tag has seen that tag's keys. This revokes the device, lists the tags it keyed, then rekeys the reachable ones on another device or retires the rest in bulk. A retired tag stops verifying and its bindings end as a single retire ends them. The calls act in the mode of the key, live or test.

The blocks run against `npm run dev` (`http://localhost:5173`) unless `BASE_URL` is set. For production set `BASE_URL=https://passbook.mobile` before step 1; agents never run it there (AGENTS.md), the owner does. Background: [operations](../operations.md).

## Prerequisites

- A key of the organization, made in the Console (API keys), with scopes `scanning:write`, `nfc:read` and `nfc:keys`, in the mode of the tags. `nfc:keys` stands for `org:manage` on these routes; a key with only `nfc:write` is refused (403). `keyedBy` on a tag and the `keyedBy` filter show only to a key with `nfc:keys` or a session with `scanning:manage`; any other caller who sends the filter gets 403. A rekey job (4a) needs a live key.
- `PASSBOOK_KEY` holds that key, exported in your shell or defined by a Ledge profile. The blocks send it on stdin and never print it.
- `curl` and `jq` are installed. Locally: `npm run dev:vars` and `npm run db:local` ran once ([[Local Dev Setup]]), `npm run dev` is up and the demo data is seeded ([[Local Demo Data and Visual Sweep]]); make the key in the dev Console.
- `DEVICE_ID` is the id of the compromised device: the scanner id shown in the Console (Scanners). The scanner list needs a signed-in session; a key cannot read it.

## Parameters

`BASE_URL` defaults to the dev server. `ORG_ID` is only for a platform admin acting in an organization; `KEY_IP` only when the key has an IP range (sent as `cf-connecting-ip`, as in [[Platform Keys]]).

```sh name=set-params confirm=no
export BASE_URL="${BASE_URL:-http://localhost:5173}"
export DEVICE_ID="${DEVICE_ID:-}"
export ORG_ID="${ORG_ID:-}"
export KEY_IP="${KEY_IP:-}"
```

One function for every call, so the key never appears on a command line.

```sh name=define-call confirm=no
: "${PASSBOOK_KEY:?export PASSBOOK_KEY first}" && pbk() { curl -sS -w '\nHTTP %{http_code}\n' -K - ${KEY_IP:+-H "cf-connecting-ip: $KEY_IP"} -H 'content-type: application/json' "$@" <<CFG
header = "Authorization: Bearer $PASSBOOK_KEY"
CFG
}
```

Check the key before anything changes. Expect `HTTP 200`; 401 `INVALID_API_KEY` is a wrong, expired or out-of-range key, 403 a missing scope.

```sh name=check-key confirm=no
: "${DEVICE_ID:?run set-params, then set DEVICE_ID}" && pbk "$BASE_URL/api/v1/nfc/tags?keyedBy=$DEVICE_ID&limit=1${ORG_ID:+&orgId=$ORG_ID}" | tail -n 1
```

## 1. Revoke the device

Do this first: the device stops taking jobs. The answer is the scanner plus `keyedTags`, the count of tags it keyed that are still active, and the audit records the same number. Revoking twice changes nothing. If a new device replaces this one, pairing it with `replaces` set to `DEVICE_ID` (Console, step-up sign-in) revokes this one when the code is redeemed and the pairing answer carries the same `keyedTags`; the steps below still apply.

```sh name=revoke-device confirm="Revoke the device DEVICE_ID so it can no longer scan or key?"
: "${DEVICE_ID:?run set-params first}" && pbk -X POST "$BASE_URL/api/v1/scanners/$DEVICE_ID/revoke" | sed '$d' | jq '{keyedTags, code}'
```

```text
{ "keyedTags": 250, "code": null }
```

## 2. List the tags it keyed

Tags whose latest keying record is this device, retired ones included (state `retired`); add `status=spare`, `assigned`, `lost` or `lent` to list only active ones. Pages of 100; a `nextCursor` that is not `null` means more.

```sh name=list-keyed-tags confirm=no
: "${DEVICE_ID:?run set-params first}" && pbk "$BASE_URL/api/v1/nfc/tags?keyedBy=$DEVICE_ID&limit=100${ORG_ID:+&orgId=$ORG_ID}" | sed '$d' | jq '{count: (.items | length), nextCursor, tags: [.items[] | {id, hint, label, state}]}'
```

## 3. Decide

Tags the staff can still reach are rekeyed on another device (4a): the record is replaced and the tag stays in use. Everything else is retired (4b). A tag keeps verifying until it is rekeyed or retired, so retire when in doubt; a retired tag is replaced by keying a new one.

## 4a. Rekey a reachable tag on another device

Pick a live device that can take a rekey job: its scanner id is in the Console, which lists the devices that can rekey (the device list needs a session; a key cannot read it). Then ask it to rekey one tag. The job runs when the tag is tapped on that device, and the device must be online (409 `TAG_DEVICE_UNREACHABLE` if not). Repeat per tag. A rekey stays on the tag's keyset and needs a live `nfc:keys` key.

```sh name=set-rekey-params confirm=no
export OTHER_DEVICE_ID="${OTHER_DEVICE_ID:-}"
export TAG_ID="${TAG_ID:-}"
```

```sh name=rekey-tag confirm="Ask OTHER_DEVICE_ID to rekey tag TAG_ID?"
: "${OTHER_DEVICE_ID:?set OTHER_DEVICE_ID from list-rekey-devices}" && : "${TAG_ID:?set TAG_ID from list-keyed-tags}" && pbk -X POST "$BASE_URL/api/v1/nfc/tag-jobs${ORG_ID:+?orgId=$ORG_ID}" -d "{\"deviceId\":\"$OTHER_DEVICE_ID\",\"kind\":\"rekey\",\"tagId\":\"$TAG_ID\"}" | tail -n 1
```

Once the job finishes, the tag lists under the new device, not under `DEVICE_ID`.

## 4b. Retire the rest in bulk

Each call retires up to 100 tags and answers `{retired, remaining}`. The loop repeats until `remaining` is 0, at most 50 calls; run the block again if it stops early. Repeating is safe: retired tags are not selected again, and a call killed midway resumes where it stopped. Each call that retires tags writes one `tag.bulk_retired` audit entry with the ids and their count. The block ends non-zero while tags remain.

```sh name=retire-keyed-tags confirm="Retire every active tag keyed by DEVICE_ID?"
: "${DEVICE_ID:?run set-params first}" && REMAINING=1 && for i in $(seq 50); do
  OUT=$(pbk -X POST "$BASE_URL/api/v1/nfc/tags/retire${ORG_ID:+?orgId=$ORG_ID}" -d "{\"keyedBy\":\"$DEVICE_ID\"}" | sed '$d') &&
  echo "$OUT" | jq -c . &&
  REMAINING=$(echo "$OUT" | jq -r '.remaining') || break
  [ "$REMAINING" = "0" ] && break
done; [ "$REMAINING" = "0" ]
```

```text
{"retired":100,"remaining":150}
{"retired":100,"remaining":50}
{"retired":50,"remaining":0}
```

To retire named tags, send `{"tagIds":[...]}` (1 to 500 ids). The answer then also carries `notFound`, the number of ids that are not tags of this organization and mode; they are left alone. If none of the ids is found: 404 `TAG_NOT_FOUND`.

## 5. Verify

No active tag is left under the device (tags you rekeyed list under their new device; retired ones stay listed as `retired`). Each state is asked on its own, and the block ends non-zero if any has a tag:

```sh name=verify-none-left confirm=no
: "${DEVICE_ID:?run set-params first}" && for S in assigned lent lost spare; do
  pbk "$BASE_URL/api/v1/nfc/tags?keyedBy=$DEVICE_ID&status=$S&limit=1${ORG_ID:+&orgId=$ORG_ID}" | sed '$d' | jq -e '(.items | length) == 0' >/dev/null || { echo "$S: tags left"; FAIL=1; }
done; [ -z "$FAIL" ]
```

Then look for `tag.bulk_retired` and the revoke in the Console audit log.

## 6. Optional: a new page keyset version

Page-keyed tags share one keyset, and the device saw its K1. A new key version restores K1 privacy tag by tag: each tag needs a rekey (4a) before its URL is private again, and retired tags need nothing. Skip it when the tags are all retired.

Find the page keyset (`pageKeying` true). Rotate it in the Console, which needs a sign-in less than 10 minutes old; no key can. Rotating leaves the old version in use; revoking that version forces every tag on it to be written again, a separate and deliberate step.

```sh name=list-keysets confirm=no
pbk "$BASE_URL/api/v1/nfc/keysets${ORG_ID:+?orgId=$ORG_ID}" | sed '$d' | jq '[.items[] | select(.pageKeying == true)]'
```
