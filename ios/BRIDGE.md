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
| `unavailable` | no window to present from | `NO_BROWSER` |

Success sends no event. The web view navigates to the landing page.

## Sequence

1. The app makes verifier V, challenge C = b64url(SHA-256(V)), state S, binding B and `bind` = b64url(SHA-256(B)). None is stored; V, B and S live in memory for the flow.
2. It sets `__Host-wallet_native=B` in the web view's cookie store, then opens `https://passbook.mobile/auth/native/start?challenge=C&state=S&bind=…&platform=ios&next=…` (plus `step_up=1`, `prompt=login`) in an ephemeral `ASWebAuthenticationSession` with `callback: .https(host: "passbook.mobile", path: "/auth/native/return")`.
3. The session ends on `/auth/native/return?code=H&state=S`. The app checks S.
4. The app loads `POST /auth/native/exchange` (`code=H&verifier=V`, form-encoded, no other headers) in the web view, which holds B. The server sets the session cookie and redirects to the landing page.
5. Cancel, error, timeout, page change, web content crash: session cancelled, binding cookie removed, flow dropped.

The code H is never logged or stored. A tapped `/auth/oidc/start` link in the page is intercepted and run as a flow.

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
