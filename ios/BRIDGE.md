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

`nfcRead` on the legacy NDEF session used to end with `cancelled` on wire v1. It now emits a v2 `nfc-tag` scan with `tech: "unknown"` and no `uid`; on v1 it still emits `cancelled`. Pages that need a uid must use `tagRead`.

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

## Crash reports

Feature `crashReports`, op `crashReportsAck`. MetricKit crash, hang, CPU and disk-write diagnostics, plus web content terminations, are reduced to `{id, kind, at, appVersion, os, detail}`. Detail keeps only the termination namespace and code; no paths, names or PII. Ids are stable (`mx-<hex>`). The queue is a JSON file in Application Support: at most 20 reports, 100 remembered acked ids. The reports go out as `crashReports` events after `ready` when the page lists the feature, and again on each hello until `crashReportsAck` removes them.

## Downloads and dialogs

Download names with an installable or runnable extension (apk, exe, sh, jar and the rest of Android's list) are renamed to `.bin`. JavaScript alert, confirm and prompt dialogs are not shown: the shell has no `WKUIDelegate` handlers for them.
