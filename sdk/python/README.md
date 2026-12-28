# passbook-sdk

Python client for the PassBook API. Python 3.10+, `httpx` and `pydantic` v2.

```python
import os
from passbook import PassBook

pb = PassBook(api_key=os.environ["PASSBOOK_KEY"])

pass_ = pb.passes.create({
    "templateId": "0193a1b2-7c00-7000-8000-0000000000b1",
    "input": {
        "eventName": "Harbor Night",
        "venueName": "Harbor Hall",
        "venueRegion": "Cupertino, CA",
        "startsAt": "2030-06-01T19:00:00-07:00",
        "endsAt": "2030-06-01T22:00:00-07:00",
        "attendee": "Ada Example",
        "ticketId": "TICKET-0001",
    },
})
```

Resources and methods are named as in the API reference, in snake_case: `pb.passes.create`, `pb.passes.channels.update`, `pb.webhook_endpoints.rotate_secret`. Path parameters come first, then the body (a dict or a model from `passbook`), then the query as keyword arguments, then the options.

Responses are pydantic models with the API's own field names (`pass_.publicUrl`). A field that is a Python keyword gets a trailing underscore (`event.pass_`) and is still `pass` on the wire. Unknown fields are kept in `model_extra`.

## Test mode

A `pbp_test_` key only sees test data, and sandboxes never issue real passes. `pb.mode` reports `"live"` or `"test"` from the key.

## Options

```python
PassBook(api_key, base_url="https://passbook.mobile", http_client=None, max_retries=2, timeout=60.0, api_version=None, user_agent=None)
```

`api_version` is sent as `PassBook-Version` (default: the newest version this SDK was generated against); `user_agent` replaces the User-Agent. Every method also takes `idempotency_key`, `headers`, `max_retries` and `timeout`. Use the client as a context manager, or call `close()`.

## Idempotency and retries

Operations that accept an `Idempotency-Key` (such as `passes.create`) get a fresh UUID per call, reused on every retry. Pass your own to make a retry safe across processes: `pb.passes.create(body, idempotency_key=f"booking-{booking.id}")`.

The SDK retries 429, 5xx and network errors with backoff and jitter, `max_retries` times, and waits out `Retry-After` up to 60 seconds. A 429 is retried for every call. A 5xx or network error is retried for GET, PUT and DELETE, and for POST and PATCH that carry a key. Other writes are not repeated, since the first may have run.

## Pagination

A list returns a `Page`. Iterating it walks every item on every page; `.items` is the first page and `.pages()` walks pages whole.

```python
for pass_ in pb.passes.list(limit=50):
    print(pass_.id)
```

## Errors

A non-2xx answer raises an `ApiError` subclass chosen by status: `BadRequestError` (400), `AuthenticationError` (401), `PermissionDeniedError` (403), `NotFoundError` (404), `ConflictError` (409), `ValidationError` (422), `RateLimitError` (429), `ServerError` (5xx). Branch on `code`, which is stable:

```python
try:
    pb.passes.retrieve(pass_id)
except passbook.NotFoundError as e:
    print(e.code, e.request_id, e.docs_url)
```

`PassBookConnectionError` means no answer came. `ResponseError` means a 2xx answer did not match the documented shape; `.data` holds what was sent.

## Webhooks

```python
event = passbook.verify_webhook(raw_body, request.headers, os.environ["PASSBOOK_WEBHOOK_SECRET"])
```

Pass the body exactly as received. The signature is HMAC-SHA256 over `<timestamp>.<body>`; the timestamp must be within 300 seconds (`tolerance_seconds`). While a secret rotates either secret verifies, and `secret` may be a list. Raises `WebhookSignatureError` with `reason` `missing_header`, `malformed`, `timestamp_out_of_range` or `mismatch`.

## Maintaining

`passbook/_generated` and `tests/ops.json` are generated: `node tools/gen-sdk-py.ts` at the repository root rewrites them from `docs/api/openapi.v1.json` and `docs/api/sdk-names.json`, and `--check` fails on drift. Test with `pip install -e '.[test]' && pytest`. Publishing is the owner's step.

## Tag station

`pip install "passbook-sdk[station]"` adds `passbook station program`, which keys factory NTAG 424 tags on a USB PC/SC reader through the program relay. The key comes from `PASSBOOK_KEY` or the OS keychain (`passbook station key`), never an argument, and needs `nfc:program`. See the [tag station guide](https://passbook.mobile/developers/guides/tag-station).

### Resident Test lane

`Lane` requires a paired fixed reader, trusted field watcher, protected journal, local sealer, authority and separate cue and result callbacks. The programming loop cannot supply them. `Lane.removed()` records a confirmed empty RF field. A disconnect never establishes that condition.

`Authority.authorize` checks the signed intent against the current pairing and local authorization state. Keep this check local and free of side effects. The lane repeats it around journal writes and authority calls. A detection already one second old cannot start a read. Loss of authorization leaves the operation pending. Recovery can query or cancel the original operation only after authorization returns.

After the cue, continuing without a card requires an independent lane controller. Supply `encounter_present` only when that controller can confirm continuously that the armed encounter is current. The callback receives its identifier and must return exactly `True` from a current local observation. Never substitute a constant, a cached approval or an antenna's detection flag. A changed encounter, unavailable sensor or late reply prevents a visible approval. The controller must independently fence and deduplicate passage commands. The SDK does not operate a barrier.

### Local Test lane report

`passbook station report` reads one UTF-8 JSON Lines trial from standard input and returns aggregate JSON. It runs offline with the base SDK. It never opens a reader, authenticates a card, authorizes passage or certifies hardware. Each line holds one object, up to 1,024 characters including its newline.

Keep the material configuration and independent sensor log with the trial. Use a separate stream for each combination of card lot, antenna, reader, firmware, driver, OS, network, workload and verification authority. Omit names, tag identifiers, pass data, payloads, keys and timestamps.

This synthetic two-arrival example has one missed read and insufficient data for a timing claim.

```jsonl
{"source":"fixture","trial":"routine","authority":"central","arrivals":2,"elapsed_ns":4000000000,"uncertainty_ns":500000,"authorized_units":1,"crossings":1,"duplicate_authorizations":0,"unverified_successes":0,"unauthorized_crossings":0,"unexplained_gaps":0}
{"ordinal":1,"population":"solo","outcome":"approved","reads":1,"retaps":0,"timed_out":false,"queue_depth":0,"release":92000000,"verified":183000000,"decision":243000000}
{"ordinal":2,"population":"solo","outcome":"missed","reads":0,"retaps":0,"timed_out":true,"queue_depth":1}
```

The header requires every field shown. Use `fixture` or `instrumented`, `routine`, `peak`, `soak` or `interruption`, and `central` or `venue`. Supply the arrival count from the demand recorder, the full elapsed time and clock uncertainty in nanoseconds, independent authorized unit and crossing totals, and all four discrepancy counts. Report one to 100,000 consecutive arrivals per file without trimming failed attempts.

Each arrival needs its one-based `ordinal`, `population`, `outcome`, `reads` during the first presentation, additional presentations as `retaps`, an observed `timed_out` boolean and `queue_depth`. Use populations `solo`, `group`, `negative`, `exception`, `outage`, `cold` or `recovery`. Outcomes are `approved`, `refused`, `assistance`, `pending`, `recovered` or `missed`.

- `release`, `verified` and `decision` are cumulative nanoseconds from stable detection to the visible removal cue, durable verification and visible committed decision. Approvals require all three. Omit unreached milestones.
- `polling`, `pending_age` and `headway` are optional independent durations in nanoseconds.
- Measured percentiles describe observed milestones. The six deadline checks count missing milestones as misses and add clock uncertainty before comparison. Solo and group each require 10,000 arrivals. The p95/p99 limits in milliseconds are 100/160 for release, 200/330 for verification and 250/400 for the decision.
- Exit 2 rejects malformed data without echoing input. Exit 1 reports an integrity discrepancy. Exit 0 means the report was produced without a detected discrepancy. Inspect each `deadline_assessment` separately. Declarations and counters require independent review.
