# Bridge: sign-in and links

Wire contract: `src/shared/contracts/native-shell.ts` (`NativeShellOp`, `NativeShellEvent`). Server side: `src/worker/modules/auth/native-*.ts`.

## Feature

`nativeSignIn` is listed in `ready.features` once `hello` is accepted. The page offers native sign-in only when it is present.

## Op `signIn`

`{ version, op: 'signIn', id, next, stepUp?, prompt? }`. Only after `hello`. `next` must be an app path (`/…`, 512 characters at most, no `//`, no backslash, no dot segments, never under `/auth`).

One flow at a time. A second `signIn` while one runs is answered `signInEnded { outcome: 'failed' }` for the second `id`; the first continues.

## Event `signInEnded`

`{ event: 'signInEnded', id, outcome, code? }`, sent only when the flow did not end in a navigation.

| outcome | when | code |
| --- | --- | --- |
| `cancelled` | the person closed the sheet | none |
| `failed` | bad request, session error, 10 minute timeout, cookie not set | none |
| `failed` | the callback `state` is not ours | `STATE_MISMATCH` |
| `failed` | the callback is not our `/auth/native/return` link or has no 43 character code | `LINK_UNVERIFIED` |
| `unavailable` | no window to present from, or no web view to exchange in | `NO_BROWSER` |

Success sends no event. The web view navigates to the landing page.

## Sequence

1. The app makes verifier V, challenge C = b64url(SHA-256(V)), state S, binding B and `bind` = b64url(SHA-256(B)). None is stored; V, B and S live in memory for the flow.
2. It sets `__Host-wallet_native=B` in the web view's cookie store, then opens `https://passbook.mobile/auth/native/start?challenge=C&state=S&bind=…&platform=ios&next=…` (plus `step_up=1`, `prompt=login`) in an ephemeral `ASWebAuthenticationSession` with `callback: .https(host: "passbook.mobile", path: "/auth/native/return")`.
3. The session ends on `/auth/native/return?code=H&state=S`. The app checks S.
4. The app loads `POST /auth/native/exchange` (`code=H&verifier=V`, form-encoded, no other headers) in the web view, which holds B. The server sets the session cookie and redirects to the landing page. WKWebView sends this POST with `Origin: null`, `Sec-Fetch-Site: none`, the `PassBookStaff/<v> (ios)` user agent and the binding cookie (observed in a DEBUG build), which is what the server's guards accept.
5. Cancel, error, timeout, page change, web content crash: session cancelled, binding cookie removed, flow dropped.

The code H is never logged or stored. A tapped `/auth/oidc/start` link in the page is intercepted and run as a flow (see below).

## Sign-in and navigation rules

- The endpoints come from the web view's trusted origin: `https://passbook.mobile`, or in a DEBUG build the one `PASSBOOK_DEBUG_START_URL` origin. Never from page input.
- The binding cookie is `__Host-wallet_native`: Secure, HttpOnly, SameSite=Lax, Path=/, host-only, 300 seconds. The app removes it when the exchange page settles (loaded or failed), and on cancel, error, timeout, page change, crash and scene teardown.
- The web OIDC flow never runs in the web view. A navigation to `/auth/oidc/start` on `passbook.mobile` is cancelled whatever started it (link, form, script, redirect, subframe, new window). It starts a native flow only when the main frame of a bridge page asked; anything else is dropped.
- Polaris ID (`id.plrs.im`, its subdomains, with or without the root dot) never loads in the web view and never reaches Safari. Every navigation type is checked, including `.other` and new windows, before any load. An end-session navigation (it names `post_logout_redirect_uri`) loads that address in the web view when it is a PassBook page, else `/scan`. Any other issuer address is refused.
- `signIn` is honoured only from the main frame of a page on a bridge origin, at any path (the admin step-up dialog sends it from `/admin`).
- One helper, `NavigationPolicy.trustsPage`, makes every trust decision (messages, emitted events, camera, capabilities, customer display, sign-in). It reads the main frame's `webView.url`, never a frame's request URL, so all gates see the same page. `hello`, `signIn`, `openSettings`, `openWindow`, `download`, `print` and the events `signInEnded` and `shellResult` work from any page on the bridge origin; `ready` goes to any such page after its `hello`, with the feature names only; `capabilities` and the capability fields stay `/scan`-only. Every other op and event needs `/scan` or `/scan/…`. The path check is defence in depth, not isolation: real isolation needs the scanner on its own `scan.` origin (owner's decision).

## Event `signInEnded` with `id: "link"`

A tapped `/auth/oidc/start` link has no page request id. Its flow reports under `id: "link"`, so the page treats that id as the link it did not start.

## Links in the middle of a flow

A link that loads a page while a flow runs ends the flow like any navigation does: the sheet is cancelled, the cookie removed, no event (the page is gone). A return link with the flow's `state` finishes the flow instead; one with another `state`, or with none pending, is ignored. A second window's link goes to the primary scene's scanner.

## Re-runs on defaults changes

`UserDefaults.didChangeNotification` re-runs the managed pairing check on every change to the app's defaults. The stored fingerprint of an applied `pairUrl` keeps the link from loading again. The scanner page shows `previewPair` and asks for confirmation before it pairs, so a link never pairs on its own.

## One-way upgrade: website data store

Both web views (scanner and customer display) use a dedicated `WKWebsiteDataStore(forIdentifier:)`. On the first launch after upgrading, the old default store is purged once: a paired device must pair again, and scans queued but not yet synced are lost. There is no way back to the old store. Production has no scanners, so this is accepted.

## Legacy NDEF session

`nfcRead` reads through the tag reader on v2 when tag reading is available, so the `nfc-tag` scan carries `uid`, `uidRandom` and `tech` like `tagRead`; while a scan or tag read is in flight it ends `cancelled`, not `busy`; on v1 it still emits `cancelled`.
The legacy NDEF session (`tech: "unknown"`, no `uid`) runs only when tag reading is unavailable.

## On-tag records

A signed on-tag record must stay under 1024 bytes of decoded text. A larger record is skipped, the app logs `nfc.ndefRecordSkipped`, and the web gets no event for it.

## Links

Associated domains in `PassBookScanner.entitlements`: `applinks:passbook.mobile`, `webcredentials:passbook.mobile`. The server serves the association file; adding the capability to the App ID is an owner step in the Developer portal.

| URL | Route |
| --- | --- |
| `https://passbook.mobile/scan…` (with `#pair=`) | loads in the scanner |
| `https://passbook.mobile/auth/native/return` | finishes a pending sign-in, else ignored |
| any other https link | system browser |
| userinfo, other schemes | dropped |

Only the exact host `passbook.mobile` is in-app. Cold start (`willConnectTo`) and warm (`scene(_:continue:)`) both route through `LinkRouter`.

## Managed app configuration

Key `com.apple.configuration.managed`:

| key | value |
| --- | --- |
| `startUrl` | `https://passbook.mobile/scan…`, where the app opens |
| `pairUrl` | `https://passbook.mobile/scan#pair=<code>`, applied once per distinct value |

Anything else is dropped. Only a hash of an applied `pairUrl` is remembered. Launch order: opening link, new `pairUrl`, `startUrl`, `/scan`.

## Device modes: `deviceMode`, `power`

The shell decides the mode; the page only hints. Op `deviceMode` carries `id` and nothing else and triggers a read of `GET /scan/device/type` (app origin, device cookie, no redirects, strict parse, fail closed). Features `deviceMode` and `power` are advertised. A `type` read that names the locked device in `replaces` (same org) rebinds the stored identity to the reading device first, with no wipe; the server's type then decides the lock as for an in-place switch (kiosk stays locked, scanner or operator releases). Events `deviceMode`, `lockChanged` and `power` go only to the `/scan` main frame of the app origin; `power` at most once a minute.

- Customer screen, Monitor and Kiosk lock (Autonomous Single App Mode where supervised, else Guided Access only when it is really on, else `lock: 'none'`, `lockSupport: 'manual'`), keep the screen awake, hide the bars, turn the external display off and navigate `/scan` only.
- Dedicated staff devices: managed app config `dedicated` (Bool, beside `startUrl` and `pairUrl`) makes a paired Scanner or Operator ask for Autonomous Single App Mode after the type read, after pairing and on foreground. The identity is stored for them like a locked one's. The reported `lock` is the OS's (`asam` only once accepted). A refused request (unsupervised, no ASAM allowance) reports `none` and is retried only on foreground or the read timer, 30 s doubling to 15 min. Release on `unpaired`, on a lost credential (wipe, no lock kept) and on a type that neither locks nor is dedicated; a switch to Kiosk, Customer screen or Monitor keeps the lock. A read that keeps failing, or `dedicated` removed while the device is offline, keeps ASAM (fail-closed); the next successful read releases it. `lockTask` is not advertised on iOS: ASAM is the iOS lock and is reported as `lock: 'asam'`.
- Locked profiles allow only the contract's `lockedAllowedOps`. Anything else answers `shellResult { ok: false, code: 'NOT_PERMITTED' }` (dropped when there is no id). Negotiation never relaxes the profile.
- Release only when the read names this device and org with a `leave` type, or answers 401 `unpaired` for them. Release wipes cookies, website data and the push token. A page message, `removed`, another device or org, a failed read or a lapsed plan keep the lock. Teardown never wipes.

## Screen brightness (feature `brightness`)

The page owns the backlight on Customer screen, Monitor and Kiosk. The feature is advertised there only (never on Scanner, Operator or unmanaged); the router answers `NOT_PERMITTED` elsewhere. Op `brightness { id, level, rampMs? }` answers `shellResult { id, ok }`; a non-number, NaN, non-integer `rampMs` or unknown key answers `ok: false, code: 'UNSUPPORTED'`, as does a screen that is not the built-in one (the screen of the app's own window scene, not an AirPlay, wired or Stage Manager display). A page that is not `/scan` at the app origin gets no reply.

- `level` clamps to 0.05 to 1, `rampMs` to 0 to 5000. Ramps are linear at most 30 times a second; a newer op replaces the one running. Reduce Motion applies the level at once.
- `level: null` ramps to the level captured before the first write, then stops overriding. With nothing captured it answers `ok` and does nothing.
- `{original, lastWritten}` is saved before the first write, then at most once a second during a ramp and once when it ends. At launch the original goes back only if the screen still reads `lastWritten` within 0.01; otherwise the record is dropped.
- A new document, a lost web process, scene disconnect and the `restoreBrightness` teardown step put the original back at once. Resigning active stops the ramp at once, saves the record, and puts the original back after 300 ms (at once on entering the background, which a background task also covers); a return inside that window (Control Center, a Guided Access prompt) writes nothing. The request is kept: the return after a restore captures again and reapplies. An activation with no resign before it (launch) keeps the original already captured. An op in the background, or before the first activation, answers `ok` and applies on activation. An op that arrives before the window exists answers `ok` and applies as soon as the scene attaches. The release of a lock restores before the profile drops.
- The built-in screen is `UIScreen.main` (deprecated, but the device's own panel; the `.windowApplication` scene role cannot tell under Stage Manager). A move to an external display (a screen that is not the built-in one) puts the original back on the old screen. It is not transient: the next op answers `UNSUPPORTED`, and the page learns of the move only then. The request applies again if the window returns to the built-in screen.

## Tag writing (feature `tagWrite`, with `tagWriteRecord`)

Offered when the device reads NFC. Needs a `tagSession` with `intent: 'write'` (hold and `expiresAt` within 5 minutes); after `expiresAt` the app answers the op and sends `tagLost`.

While a `tagSession` still waits for a tag its session id is the op id, and `tagSessionEnd{session: <op id>}` closes the sheet quietly (no `tagLost`); once a tag is held only the minted session id ends it.

- `tagCommand{id, session, frames}`: raw Type 2 frames through `sendMiFareCommand`, in order. The app reads page 3 itself and takes the chip from its own `GET_VERSION`; each frame must pass `isType2FrameAllowed` (`write` list: reads, `GET_VERSION`, `PWD_AUTH`, `A2` to user and config pages). Page 3 is written only while it reads `00000000`. Lock frames need a verified hold that allows the lock and the page's own request (the stricter wins). Reply `tagCommand{id, session, responses, refused?:'APDU_REFUSED'}`; a one-byte answer other than `0A` stops the run.
- `tagWrite{id, session, ndef, lock}` (Types 3, 4, 5): `writeNDEF`, then `writeLock` for `lock:'permanent'` (refused with `UNSUPPORTED` unless the verified hold says `permanent`), then a read-back. Reply `tagWritten{id, session, tag}` (`tag` is the read-back) or `tagWriteFailed{id, session, code}`: `TAG_READ_ONLY`, `TAG_TOO_SMALL`, `TAG_LOST` (also ends the session) or `UNSUPPORTED` (Type 2, a read session, a bad record, a record over 1024 bytes). A record over 1024 bytes is refused, never truncated.
- `B` records are TNF 5 with an empty type; the base64url value is decoded to the payload. `T` records are UTF-8 with language `en`.
- `frames` and `responses` are never logged.

### Hold verification (feature `tagHold`, op `tagSessionHold`)

The hold id a page names is a claim. Once the tag is held the shell fetches it: `GET /api/v1/scan/tags/writes/{UUIDv7}/hold` on the pinned app origin, device cookie, header `x-tag-uid`, ephemeral session, no redirect, no cache. A Swift port of `parseTagHold` and `verifyTagHold` (`HoldVerifier.swift`, vectors `test/vectors/tag-hold.json`) decides; any status but 200, a redirect, a network error, a body that does not parse strictly or a missing fetcher is `HOLD_UNVERIFIED` (fail closed).

- Events: `tagSessionHold{session, ...}` once verified, else `tagHoldFailed{code}` (`HOLD_UNVERIFIED`, `HOLD_UID_MISMATCH`, `HOLD_INTENT_MISMATCH`, `HOLD_EXPIRED`, `SESSION_NOT_READ`). Until a hold is verified every write and program step is refused. The effective intent is `read` until then.
- The window is `min(expiresAt, now + 5 min)` on a monotonic deadline (a wall clock set back does not extend it) and replaces the claimed timers. A frame after it answers `refused: 'HOLD_EXPIRED'`.
- `tagSessionHold` upgrades an open read session. The first hold id fixes the session; a repeat of the same id fetches again. A changed purpose, or a changed or dropped bind, is `HOLD_UNVERIFIED`; adding a bind is allowed. A refused hold frame in a read or program session sends `tagHoldFailed`, then `tagLost`, and ends the session; a start hold that fails leaves a read session; a write session keeps its own behaviour.
- Lock level is `TagLock.effective(pageLock, verdict)`: a page cannot raise it past the hold.
- G-8, `read` intent: only `9060000000`, `90AF000000` (while the last answer was `91AF`) and `903C0000010000`, uppercase and exact. `90 71` is never allowed under `read`.
- G-8, `program` with a `blank` hold: `9071000002000000` exactly (keyNo `00`), counted per session: one before the lift, four in all after it. A re-sent `tagSessionHold` or a re-fetch never resets the count. A `rekey` or purposeless hold has no count and no keyNo rule.

Zero-key lift (feature `tagBlankLift`, `TagSessionMachine+Lift.swift`, vectors `test/vectors/ev2-zero-key-lift.json`): a blank hold's challenge and `part2Sha256` come only from the shell's own fetch. The one AuthenticateEV2First part 2 the server built may go out when all hold: the hold is `blank` with a bind and the session is `program`; the lift is unspent and the frame is the first one sent; the monotonic deadline (fetch time + window) has not passed; the card's part 1 answer equals the hold challenge; the header is `90 AF 00 00 20`, length 37 or 38; SHA-256 over `frame[5..<37]` equals `part2Sha256`; the hold is the session's hold and its UID equals the UID the shell read; the reader is not Bluetooth. Sending spends the lift. A re-fetch of the same hold refreshes the deadline and keeps the spent flag. Any other zero-key part 2 is refused. `tagBlankLift` is advertised only with `tagHold` and never on Bluetooth.
- Every refusal in a `read` or `program` session (allow-list, rule, count, lift, unsendable frame) answers, then sends `tagLost` and ends the session. The hold window is checked first: `HOLD_EXPIRED`. `write` sessions keep their behaviour.
- Binds compare case-insensitively.

## Displays

Wire contract: `src/shared/contracts/scan-displays.ts`. Feature `displays` is in `ready.features`; the page gets events and answers only when its `hello` listed `displays`.

| Message | Behaviour |
| --- | --- |
| `displays` (event) | after `hello` and on every change: `main` (view minus safe area, CSS px), `outer` (cover, Duo only; `needsCamera` until the camera-capture scene connects, `notOffered` below iOS 27.1), `external` (only while connected). `deviceKind` is `tablet`, `foldable` or `phone` |
| `assignDisplays` | full mapping, a region left out goes Off. `customer` and `off` only; `UNSUPPORTED_ROLE` for anything else, `REGION_UNAVAILABLE` for a region not listed, `UNSUPPORTED` for a bad map. All or nothing; answers `displaysResult` |
| `displayPost` | to the named region's role page as `PassBookCustomerDisplay.onmessage({data})`; dropped when none shows, the page has not finished loading, over 16384 bytes, `DISPLAY_MESSAGE_MAX_BYTES` (counted as `JSON.stringify` does, `/` unescaped) or null |

### Page hello and level

`PassBookCustomerDisplay.hello(value)` is a method on the injected object, injected at document start (main frame only). The page calls it once the object exists; it posts `JSON.stringify(value)` to the shell. It is the only message a role page can send. `value` is `{features, level}`; the shell reads `level` only, an integer 1 to 9 (`2.0` counts, `2.5` does not), in a hello of at most 1024 UTF-8 bytes; anything else is level 1. The level is forgotten when the page navigates, and a hello from the document being left is ignored. The shell is at level 2.

An inbound bridge message may be up to 17408 bytes (the 16384 post plus 1024 for the envelope). A displayed message or page hello nested deeper than 64 is dropped, as on Android: the root object is depth 0 and any value (string, number or container) deeper than 64 fails, so 64 nested arrays under a key pass and 65 do not. A lone surrogate escape (`\ud800`) reads as U+FFFD, because a Swift string cannot hold one; the rest of the message passes. Both rules are in the shared vectors.

A `displayPost` message reaches a page of level 2 or more unchanged; for level 1 or none the shell downgrades `view` as `downgradeCustomerView` does (`hold` reads as `see_desk`, the nine level-2 keys go) and drops `level`. A message over 16 KB, not a JSON object, or without a valid `status` and `revision`, `branding` or `sound` is dropped whole. Below level 2 a `view` that fails `ScanCustomerViewSchema` (icons in chips, panel rows and lines included) is removed and the rest of the message stays; `view: null` stays. Unknown keys stay. Vectors: `test/vectors/customer-display-level2.json`.

`customerBranding` takes an optional top-level `timeZone` next to `sound` (1-64 chars, `^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$`, syntax only; the page checks it with Intl). An invalid or absent one is dropped as a field and stored as nil, never the op; a valid one rides on every display message and relayed `customerBranding` as `timeZone`, never inside `branding`.

The shell loads `/scan?display-role=customer&region=<id>` in a secondary web view with `PassBookCustomerDisplay` and no `PassBookNative`, main frame limited to the bridge origin. The external scene role is `UIWindowSceneSessionRoleExternalDisplayNonInteractive` in `Info.plist`. The secondary view shares the scanner data store and may load only `/scan` with `display-role`. Legacy `customerStatus` and `customerBranding` reach role pages as `status`/`branding` plus `onmessage`, and a page that loads later gets the current values. A main reload, disconnect, Off or teardown clears the slot and forgets the role; a role page that crashes more than 3 times a minute closes its region. A display size change sends `displays`. the main web view is never touched.
## Downloads and print

No contract feature names them, so `ready.features` lists neither. Both work without a page handshake.

| Source | Result |
| --- | --- |
| https from `passbook.mobile` (or the debug origin) | download |
| `blob:`, `data:` (≤ 50 MB) from that origin | download |
| `Content-Disposition: attachment` | download |
| any other origin | refused |

Files go to `tmp/PassBookDownloads/<id>/`, then the share sheet (iPad popover anchored at the view centre). The folder is deleted when the sheet closes; leftovers are purged once per launch. Names are sanitized (path parts dropped, control and odd characters removed, 100 characters) and the size cap is 50 MB.

`window.print()` is routed by a user script to `PrintController.printPage()`, which opens `UIPrintInteractionController` with the web view's print formatter.

Hooks for kiosk mode (I8), no policy of their own: `DownloadHandler.admit(action:source:shouldPerformDownload:)`, `DownloadHandler.admit(response:canShow:source:)`, `PrintController.printPage()`.

Locked profiles (`navigation: scanOnly`): the navigation delegate skips the download paths (action and response) and `PrintController.isPermitted` refuses `window.print()`, so none of downloads, share or print runs.

## Crash reports

Feature `crashReports`, op `crashReportsAck`. MetricKit crash, hang, CPU and disk-write diagnostics, plus web content terminations, are reduced to `{id, kind, at, appVersion, os, detail}`. Detail keeps only the termination namespace and code; no paths, names or PII. Ids are stable (`mx-<hex>`). The queue is a JSON file in Application Support: at most 20 reports, 100 remembered acked ids. The reports go out as `crashReports` events after `ready` when the page lists the feature, and again on each hello until `crashReportsAck` removes them.

## Downloads and dialogs

Download names with an installable or runnable extension (apk, exe, sh, jar and the rest of Android's list) are renamed to `.bin`. JavaScript alert, confirm and prompt dialogs are not shown: the shell has no `WKUIDelegate` handlers for them.
