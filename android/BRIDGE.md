# Web verifier integration

PassBook `/scan` implements this bridge in `src/web/scan/input/native-reader.ts`. Native barcodes enter its normal input bus and receive acceptance only after the authenticated check-in API returns `ok`. Encrypted VAS is refused with an error acknowledgement until server decryption is available.

For another verifier, copy `web/reader-client.js` into its assets. Native scans are another input to the same rules.

```js
import { ReaderClient } from './reader-client.js';

const reader = new ReaderClient();
reader.addEventListener('scan', async ({ detail: scan }) => {
  try {
    // Implement this in the verifier using its authenticated, tenant-scoped API.
    const decision = await verifyScan(scan);
    reader.result(scan.id, decision); // 'accepted', 'rejected', or 'error'
  } catch {
    reader.result(scan.id, 'error');
  }
});
reader.connect();
```

`verifyScan` is the integration point, not an endpoint included in this app. Show decisions in the web UI only if `reader.result` returns `true`. Do not display an old acceptance result for a subsequent scan.

## Wire format v1

Native object: `window.PassBookNative`. Send JSON strings with `postMessage`; receive JSON strings through `onmessage`.

| Direction | Message |
| --- | --- |
| Web → app | `{version:1, op:'hello'}` |
| App → web | `{version:1, event:'ready', nfc:boolean, ecp:false, diagnostics:boolean, appVersion:string, capabilities:object}` |
| App → web | `{version:1, event:'capabilities', capabilities:object}` |
| Web → app | `{version:1, op:'start'}` / `{version:1, op:'stop'}` (NFC only) |
| App → web | `{version:1, event:'scan', id:string, readAt:number, source:'apple-vas', passTypeIdentifier:string, cryptogram:string}` |
| App → web | `{version:1, event:'scan', id:string, readAt:number, source:'barcode', value:string}` |
| Web → app | `{version:1, op:'result', id:string, outcome:'accepted'|'rejected'|'error'}` |
| Web → app | `{version:1, op:'haptic', pattern:number[]}` |
| App → web | `{version:1, event:'timeout'}` |

`cryptogram` is standard Base64 of the VAS `9F27` value. `readAt` is the Android wall clock in milliseconds, useful for display, not authoritative freshness. Barcode values are bounded to 2048 characters without control characters. Without `scanAck` (below) a single scan may be pending and results expire after 15 seconds; the app then shows "Unverified · no decision received" and sends `timeout`. The same payload from the same source within 1500 ms is dropped; anything else is forwarded. Pausing/navigating invalidates pending results. The bundled diagnostics uses a local-only `captured` acknowledgement, which cannot grant acceptance.

`haptic` plays one verdict's feedback. `pattern` is on/off durations in milliseconds, starting with an on: at most 8 entries, each 0 to 500; anything else is dropped. The web sends it only when the capability snapshot has `haptics: true`, and uses `navigator.vibrate` otherwise. Android plays the waveform; iOS maps one pulse to an impact, two to a warning and three or more to an error notification.

`ready` retains its v1 top-level fields. Both events carry the same nested capability snapshot:

| Field | Android meaning |
| --- | --- |
| `platform`, `appVersion` | `"android"` and the native application version (at most 32 characters). |
| `camera.available`, `camera.permission` | A camera is currently enumerated (or a built-in camera is known when enumeration throws). Permission is `granted`, `denied`, `restricted`, `unavailable`, or `unknown` from the current OS state and observed permission results. Android cannot always distinguish a first request from permanent denial, so the app uses `unknown` rather than guessing. Reporting never requests permission. |
| `keyboard.supported`, `keyboard.connected`, `keyboard.connectionObservable` | `true`, `null`, `false`: keyboard-wedge input uses the OS text-input path, but Android cannot reliably identify a connected barcode wedge. |
| `nfc.available`, `nfc.reading`, `nfc.formats` | `available` means NFC reader hardware is present and enabled; `reading` means native reader mode is active. Supported hardware reports `["wallet-vas"]`, including while NFC is disabled; no hardware reports `[]`. With bridge v2 it also reads third-party tags (`tag-uid`, `tag-sun`; see below). |
| `vas.deviceSupported`, `vas.available`, `vas.reader`, `vas.reason` | Native NFC hardware support is distinct from verification. `available` is always `false`: no dedicated backend verifier is integrated. `reader` is `"android-native"` when supported, otherwise `"none"`; `reason` explains the limitation. |
| `externalReader.mode`, `externalReader.connected` | `"keyboard"` and `null`; this does not claim a connected scanner or generic USB/Bluetooth serial support. |
| `haptics` | `true`: the app plays the `haptic` op. |
| `customerDisplay.supported`, `customerDisplay.available`, `customerDisplay.active` | `supported` is `true`; `available` while a secondary display can host a customer screen or one is open; `active` while one is open. The page announces itself with `PassBookCustomerDisplay.hello(value)` (a method, as on iOS; `value` is a plain object of at most 1024 UTF-8 bytes whose `level` is an integer 1 to 9, anything else reads as level 1). A page at level 2 or above gets messages as sent; below it, a downgraded copy (`hold` reads as `see_desk`, level-2 keys removed). JSON is parsed strictly with nesting capped at 64, the same rule as iOS (the root is depth 0 and any value deeper than 64 drops the message, so 64 nested arrays under a key pass and 65 do not); a lone surrogate, raw or as a `\uXXXX` escape, reads as U+FFFD, as on iOS and in `TextEncoder`, before the message is checked and counted; a repeated key keeps its last value, as in JS. A customer page receives `customerStatus` and `customerBranding` as `PassBookCustomerDisplay.status` and `.branding`, plus `onmessage({data:'{"op":"customerStatus","status":...}'})` (and the same for branding); accepted and checkedOut return to ready after 4 s, rejected and failed after 6 s. A customer display receives `customerBranding` as `{branding, sound}`, where `sound` is the Screen's Sound setting, always a boolean. `customerBranding` may carry a top-level `timeZone` (1 to 64 characters, `^[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z0-9_+-]+)*$`, syntax only): it is relayed beside `branding` and `sound` (branding stays three keys) and set as `PassBookCustomerDisplay.timeZone` (null when absent or invalid; an invalid value drops the field, not the op). |
| `hardware` | Optional array, at most 16 entries: `{kind, id, name?, builtIn, connected, state, facing?, trigger?, reason?}`. `kind` is `camera`, `barcode`, `nfc`, `keyboard`, `usb`, `bluetooth`, `display`, `haptics` or `speaker`; `state` is `ready`, `active`, `off`, `needs-permission`, `unavailable` or `error`; `connected` is `true`, `false` or `null` (unknown). `id` is at most 64 characters and never a serial or MAC. `name` is the OS name, at most 80 characters; the web keeps it on the device. `reason` is at most 120 characters. Existing fields above are unchanged. See the per-kind table below. |

`hardware` entries on Android and iOS:

| Kind | Android | iOS |
| --- | --- | --- |
| `camera` | One per `CameraManager` camera, `facing` from `LENS_FACING` (`front`, `back`, `external`). `state`: `ready` when permission is granted, `needs-permission` otherwise, `unavailable` when restricted. | One per `AVCaptureDevice.DiscoverySession` video device, `facing` from `position`; `external` for external cameras. Same states from authorization. |
| `barcode` | Built-in reader, `builtIn:true`: an installed vendor scanner service (Zebra DataWedge, Sunmi, Honeywell, Urovo, Newland) with `state:'ready'`. Listed once. `trigger:'unknown'`. A keyboard-source `InputDevice` is never reported as `barcode`, even when its name matches a scanner word; it reports `keyboard`. | Not reported. |
| `nfc` | Present when the device has an adapter: `ready`, `active` while reading, or `off` with reason "NFC is off in Settings". | Present when `NFCReaderSession.readingAvailable`: `ready`, or `active` while reading. |
| `keyboard` | External, non-virtual keyboard-source `InputDevice` (a wedge scanner looks like one), `connected:true`. Below API 34 a device with a vendor id counts as external. | `GCKeyboard.coalesced` when a hardware keyboard or wedge scanner is connected, `connected:true`. |
| `usb` | `UsbManager` devices except hubs, `name` is the product name, `connected:true`. | Not reported. |
| `bluetooth` | Bonded HID peripherals, `connected:null`, only when `BLUETOOTH_CONNECT` is already granted (for example by device policy). The app never requests it. | Not reported. |
| `haptics`, `speaker` | Vibrator present; audio output feature present. | Haptics engine support; always a speaker. |
| `display` | Not reported. | Not reported. |

Android re-sends `capabilities` on input-device changes, USB attach and detach, NFC adapter changes and resume (input-device, USB, Bluetooth bond and camera-availability changes are debounced 200 ms). iOS re-sends it on keyboard connect and disconnect, and on the other changes above.

Vendor scan broadcasts: when a vendor scanner service is installed the app also listens for its scan intent and delivers reads as `{event:'scan', source:'barcode', value}`. A broadcast can come from any app, so a value only ever becomes a normal `barcode` scan: 1 to 2048 characters, no control characters, one read at a time and duplicates within two seconds dropped by `ScanGate`, exactly as for typed input. Receivers are registered `RECEIVER_EXPORTED`, which Android 13+ requires for broadcasts from other apps. The manual action and extra in Settings still work.

| Vendor | Action and extra | Status |
| --- | --- | --- |
| Zebra DataWedge | `im.plrs.passbook.reader.action.SCAN`, string extra `com.symbol.datawedge.data_string` | Confirmed. The action is chosen in the profile, so the app sends `SET_CONFIG` once (action `com.symbol.datawedge.api.ACTION`, `CONFIG_MODE` `CREATE_IF_NOT_EXIST`, later versions `UPDATE`, no `RESET_CONFIG`) to create its own device-wide profile "PassBook Scanner" bound to this package: barcode input, Intent output as broadcast (`intent_delivery` 2), no intent category, keystroke output off (profile version 2 adds the KEYSTROKE plugin with `keystroke_output_enabled` false through `UPDATE`, so one scan is not delivered twice; version 1 left it on). It asks for `SEND_RESULT`, stores a done flag only on `SUCCESS`, and logs a failure as `scan.datawedge_config_failed code=<RESULT_CODE>`. The profile stays after uninstall. Receivers also accept the `DEFAULT` category, which DataWedge may add. Not yet run on a Zebra device. [Result codes](https://techdocs.zebra.com/datawedge/latest/guide/api/resultinfo/), [tutorial (category left blank, Broadcast delivery)](https://techdocs.zebra.com/datawedge/latest/guide/api/tutorials/) [Set Config](https://techdocs.zebra.com/datawedge/latest/guide/api/setconfig/), [Intent output](https://techdocs.zebra.com/datawedge/latest/guide/output/intent/) |
| Sunmi | `com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED`, string extra `data` | Confirmed. Broadcast output must be on (the default; mode switch is `com.sunmi.scanner.ACTION_BAR_DEVICES_SETTING`). [Scanner guide](https://file.cdn.sunmi.com/SUNMIDOCS/Barcode-Scanner-User-Guide-20201202.pdf) |
| Honeywell | `im.plrs.passbook.reader.action.HONEYWELL_SCAN`, `data` | Unverified, off. Honeywell has no fixed action: the app that claims the scanner chooses it (needs the `com.honeywell.decode.permission.DECODE` permission, which this app does not hold) and the sample string is documented as a placeholder. Use the manual action and extra in Settings. [Data Collection Intent API](https://support.honeywellaidc.com/servlet/fileField?entityId=ka02K000000cS1bQAE&field=File_1__Body__s) |
| Urovo | `android.intent.ACTION_DECODE_DATA`, `barcode_string` | Action and extra confirmed, service package names unverified, so off. Needs the scanner output mode set to intent (`WEDGE_KEYBOARD_ENABLE` 0). [ScanManager](https://en.urovo.com/developer/android/device/ScanManager.html) |
| Newland | `nlscan.action.SCANNER_RESULT`, `SCAN_BARCODE1` | Action and extra confirmed, service package names unverified, so off. Needs Output Mode "Output via API" in the scanner settings. [ScanDemo](https://github.com/NewlandAutoID/ScanDemo), [API handbook](https://d1bx683snmhtki.cloudfront.net/MobileTerminal/Newland_Android_PDA_API_Handbook.pdf) |

Broadcast hardening, per vendor. The receiver has to be exported because the sender is the vendor's own app, so it cannot be limited with `exported=false`. Instead it is registered only while the activity is resumed, accepts at most 4 broadcast reads per second (excess is dropped and logged as `scan.broadcast_rate_limited`), bounds each value, and shares the 1500 ms same-payload dedupe with keyboard input. On API 34+ a broadcast with no sender package logs `scan.broadcast_unattributed`; it is not refused, because vendor services are not known to set one. The read's origin stays inside the app: the wire `method` enum has no broadcast value, so the server sees a normal `barcode` scan.

- Zebra DataWedge: no sender permission is documented, and broadcast delivery cannot target a component, so the profile uses broadcast (`intent_delivery` 2) with the app's own action. Delivery to an explicit component (`startActivity` or `startService`) is possible but not confirmed on a device; it is not used. The DataWedge result receiver ignores an API 34+ result that names another package.
- Sunmi: no sender permission is documented. Same hardening as above.
- Honeywell: the decode service is protected by `com.honeywell.decode.permission.DECODE`, held by the claiming app, not required of a receiver. Unverified and off.
- Deployment: allow-list installed apps through MDM; a broadcast is as trusted as keyboard entry.

"Confirmed" means the vendor documentation was checked, not the sender: any app can send these broadcasts, so reads are bounded and still need a valid code at the server.

Unverified vendors are gated by the `unverifiedScanners` flag in `ReaderConfig` (shared preference `reader`/`unverifiedScanners`, default `false`, kept when Settings is saved). With it off they are neither registered nor listed in `hardware`. A native checkbox in the Settings dialog sets it (no web UI).

Integrated engines (`ScanEngines`, `ScanEngineHandler`): a vendor is detected by an installed service package or by `Build.MANUFACTURER` (Datalogic has no known package, so only the maker finds it). Every read is parsed from the vendor's extras into a value and a symbology name; trailing CR and LF and a leading AIM identifier (`]` letter modifier) are stripped before the usual bounds. The scan event is unchanged: `source:'barcode'`, `value`. The frozen contract has no symbology or engine field, so those only reach the log as `scan.engine_read engine=<name> symbology=<name>`. Duplicates are dropped by `ScanGate` alone (1500 ms), the web's own dedupe is not repeated here. Added since the first vendors:

| Vendor | Action and extras | Status |
| --- | --- | --- |
| Zebra | symbology in `com.symbol.datawedge.label_type` (`LABEL-TYPE-QRCODE`, `-CODE128`, `-PDF417`) | Confirmed. Also detected by maker. |
| Sunmi | raw bytes in `source_byte` when `data` is absent | Confirmed. No symbology. |
| Honeywell | claim `com.honeywell.aidc.action.ACTION_CLAIM_SCANNER` sent to `com.intermec.datacollectionservice` while resumed (`DPR_DATA_INTENT`, `DPR_DATA_INTENT_ACTION`); `dataBytes`, one-letter `codeId` (`j` Code 128, `s` QR, `r` PDF417, `w` Data Matrix, `z` Aztec, `b` Code 39) | Unverified, off. Extra names remembered, not checked on a device. |
| Urovo | `barcode_type`, bytes in `barcode`; scan keys 520 to 523 consumed | Unverified, off. |
| Newland | no symbology read (`SCAN_BARCODE_TYPE` is a number whose table is not confirmed) | Unverified, off. |
| Datalogic | `com.datalogic.decodewedge.decode_action`, category `com.datalogic.decodewedge.decode_category`, `com.datalogic.decode.intentwedge.barcode_string`, `.barcode_type` | Unverified, off. Found by maker only. |

Vendor scan keys (Zebra 102 to 104, Urovo 520 to 523) are consumed in `onKeyEvent` while that vendor is in use, so they never reach the WebView as typing. No key event is synthesised. The other vendors' trigger keys are not known, so none are consumed for them. Recorded intents and their expected reads are under `app/src/test/resources/scan-engines/<vendor>/` and replayed by `ScanEnginesTest`.

Snapshots are sent at handshake, when NFC is started/stopped or its adapter changes, on activity pause/resume, and after camera permission results or camera availability callbacks. A new page must handshake again. The supplied `ReaderClient` keeps the legacy ready envelope in `reader.capabilities`; on an update it replaces `reader.capabilities.capabilities`, refreshes the legacy `nfc` boolean, and dispatches a `capabilities` event whose `detail` is the nested snapshot.

The capability snapshot contains no pass identifiers or encrypted data. For backwards compatibility only, the existing v1 `apple-vas` scan event still forwards the encrypted cryptogram to the explicitly configured trusted verifier page. PassBook's page rejects that event; do not send it through a generic scan-code API, write it to logs or analytics, or interpret capture as verification.

The handshake must run on each full page navigation. Web messaging requires Android System WebView support for `WEB_MESSAGE_LISTENER`. Upgrade WebView through your device management process if the app reports it unavailable.

The app also emits `{version:1, event:'cancelled'}` when opening native settings or pausing. The adapter clears pending requests on cancellation/timeout. `reader.result` returns `false` for an unknown, completed or cancelled scan; discard that decision in your web UI. Invalid outcome values throw. Subscribe to `timeout` and `cancelled` to clear the web result display.

## Wire format v2 (NFC tags)

v2 adds third-party NFC tags (`nfc-tag`). Everything in v1 stays. A v1 app keeps
v1: no tags, today's behaviour.

Handshake: the web sends `{version:2, op:'hello', versions:[1,2]}`. The app
answers `ready` with `version` set to the highest version it speaks. The web
sends every later message with that version.

| Direction | Message |
|-----------|---------|
| Web → app | `{version:2, op:'tagRead', id:string, prompt:string, timeoutMs:number}` |
| Web → app | `{version:2, op:'tagCancel', id:string}` |
| Web → app | `{version:2, op:'start'}` / `{version:2, op:'stop'}` with `formats:('wallet-vas'\|'tag')[]` |
| App → web | `{version:2, event:'scan', id:string, readAt:number, source:'nfc-tag', tag:{uid?:string, uidRandom:boolean, tech:'a'\|'b'\|'isodep'\|'v'\|'f'\|'unknown', type?, chip?, ndef?:{type:'U'\|'T', value:string}}}` |

- `tagRead` is one read, at most 60000 ms. iOS opens the system sheet with
  `prompt`. Android arms reader mode for one tag. `tagCancel` ends it.
- `start` and `stop` take `formats` for continuous reading (Android). Without
  `formats` they mean `['wallet-vas']`, as in v1.
- `uid` is hex, 4, 7, 8 or 10 bytes (8: ISO 15693, reversed from Android's LSB-first `getId()` to MSB-first, and sent only if it then starts `E0`; or a FeliCa IDm). `type` is `type4` only after the NDEF application was read (a program or write session does not read it, so IsoDep reports no type there), else `type2`, `type3`, `type4`, `type5` or `classic`; `chip` is set for a Type 2 tag that answers `GET_VERSION`. `ndefWritable`, `capacity` and `locked` are not reported on Android (reader mode skips the NDEF check). `uidRandom` is true when the tag shows a random
  ID (4 bytes, first byte `0x08`); the server refuses it. `ndef.value` is at most
  1024 bytes. A read carries `uid` or `ndef`, never neither.
- The `scan` event is acknowledged with `result` as in v1. A tag scan is not
  accepted until the authenticated API answers.
- Capabilities: `nfc.formats` adds `tag-uid` and `tag-sun`. New `nfc.continuous`
  (boolean) is true when the app reads tags without `tagRead`.
- Android: a tag read ends a pending `tagRead`; a `tagRead` that times out ends
  with `{event:'cancelled', id}` (the `tagRead` id), which ends only that read and
  leaves any in-flight barcode check alone. VAS is tried first and a SELECT answer of `6A82`
  falls through to the tag read. The same tag read again within two seconds is
  dropped. A tag whose NDEF value is over 1024 bytes is sent with `uid` only.
- Android ignores `nfcRead` (the iOS one-shot read): continuous reader mode is already reading. FeliCa and ISO 15693 tags are read by their 8-byte ID (tech `f` and `v`); MIFARE Classic is read as tech `a`, UID only.
- Tag data stays out of logs, analytics and URLs. The server stores a keyed hash
  of the UID, never the UID.

## Tag sessions (feature `tagProgram`)

Offered when the device has NFC. Ops `tagSession`, `apdu`, `tagSessionEnd`; events `tagSession`, `apdu`, `tagLost`. `tagCommand` and `tagWrite` belong to the tag writer.

- `tagSession{id, prompt, timeoutMs, intent, hold, expiresAt, lock}` arms reader mode for one tag and holds it. `id` is the op id. `intent` is `read` (default), `write` or `program`; `write` and `program` need `hold` and an `expiresAt` in the future and within 5 minutes, else the app answers `tagLost{session:id}`. `lock` only narrows what the verified hold allows. The app bounds the window itself and relays nothing after it. One session at a time; a second is answered `tagLost`.
- When a tag is held the app mints a random session id (UUID) and sends `tagSession{id, session, tag}`; `apdu`, `tagSessionEnd` and later `tagLost` use it. Until then every end, refusal or timeout is `tagLost{session: <op id>}`; a `tagSession` that reuses the live session's id is ignored.
- Exchanges run off the main thread; the window is checked before each APDU, on a monotonic clock.
- Feature `tagHold`: the shell fetches the hold itself (A11). On a held `write` or `program` tag it sends `GET <origin>/api/v1/scan/tags/writes/{id}/hold` with `x-tag-uid` (the tag's UID, upper-case hex) and the device cookie, to the pinned origin only: no redirects, no cache, 200 only with a JSON content type, body at most 4 KB, hold id a UUIDv7. The body goes through the same checks as `verifyTagHold` (id, intent, UID, expiry); the window is capped at 5 minutes from now. Until it verifies, the session is `read`: no lock, no PWD or PACK write, no program frame. A refusal sends `tagHoldFailed{id, session, code}` (`HOLD_UNVERIFIED`, `HOLD_UID_MISMATCH`, `HOLD_INTENT_MISMATCH`, `HOLD_EXPIRED`, `SESSION_NOT_READ`); a `read` or `program` session then ends (`tagLost`), a `write` one keeps refusing steps. Under a `read` or `program` session every refusal ends the session with `tagLost`, allow-list refusals and the read stage of a tag write included, the hold window checked first (`HOLD_EXPIRED`); only a `write` session keeps refusing step by step. A start hold that fails to verify leaves a `read` session, not an ended one. A verified hold sends `tagSessionHold{id, session, intent, lock, expiresAt}`. A step at or after the verified window is answered `apdu{refused:'HOLD_EXPIRED'}`.
- `tagSessionHold{id, session, hold, expiresAt, intent}` upgrades a held `read` session to `write` or `program`, or fetches the same hold again on an upgraded `program` session. The first hold id fixes the session; another id, or a changed purpose or bind, ends it `HOLD_UNVERIFIED`. A session opened `write`, an unknown one and an ended one answer `SESSION_NOT_READ`.
- G-8 keyless frames, as `test/vectors/reader-allow-list.json` pins them: `9060000000`, `90AF000000` only while a `GetVersion` continuation is pending, and `903C0000010000` are allowed under `read`. Under a verified `program` hold with purpose `blank` or `rekey`, the pre-hold `9071000002000000` is allowed; `90 71` is never allowed under `read`. A `blank` hold allows exactly one per session before the lift, counted across re-sent holds and re-fetches; `rekey` and purposeless holds have no count. The zero-key part two stays refused (`Ev2ZeroKey`).
- Feature `tagBlankLift` (A11b, also on `readerHold` sessions): under a natively verified `blank` hold whose verdict carries a bind `{challenge, part2Sha256}`, the shell lets exactly one zero-key `AuthenticateEV2First` part 2 through, the one the server pre-computed. The lift is set only from the shell's own fetch and holds `(holdId, challenge, part2Sha256, deadline, spent)`; the deadline is on `SystemClock.elapsedRealtime`, taken at fetch time as `now + max(0, expiresAt - wall now)`. The frame must be `90 AF 00 00 20` plus 32 bytes (37 or 38 bytes in all), the stored `E(RndB)` must equal the bind's challenge, and SHA-256 over frame bytes 5 to 36 must equal `part2Sha256` (not the whole APDU). It is sent once and then spent, only in the session that fetched it, only while the card's natively read UID equals the hold's, and only on built-in NFC or USB: Bluetooth never lifts. After the lift `90 71` is allowed up to 4 in all. A re-fetch of the same hold id may add a bind but not change or drop one, and carries the count and the spent flag over; a lift never outlives the hold, the session or the deadline. Any other zero-key part two stays refused (`Ev2ZeroKey`).
- `apdu{id, session, apdus}` relays up to 32 hex APDUs, in order, to the held tag. Each is checked against the shell's allow-list (`test/vectors/reader-allow-list.json`) whatever the page asks. A refused APDU, or an error status other than `9000`/`9100`, stops the relay; the reply is `apdu{id, session, responses, refused?:'APDU_REFUSED'}` with the responses so far. Every `apdu` op gets exactly one reply, for a stale or unknown session too (`responses: []`, refused). A tag error or expiry mid-batch sends the responses so far, then `tagLost`. Built-in NFC never passes `FF 00 00 00` pass-through frames.
- `tagLost{session}` is sent when the tag leaves, the window or `timeoutMs` ends, or the session is refused. `tagSessionEnd{session}` ends it quietly.
- Reader mode belongs to the session while it lasts, and to the resumed activity: pause, a new page or a renderer loss ends it.
- `frames`, `apdus` and `responses` are never logged or put in crash reports.

## Tag writing (feature `tagWrite`, with `tagWriteRecord`)

Offered when NFC is present and on. Needs a `tagSession` with `intent: 'write'` (hold and `expiresAt` within 5 minutes); after `expiresAt` the app answers the op and sends `tagLost`. One op at a time.

- `tagCommand{id, session, frames}`: raw Type 2 frames through `NfcA.transceive`, in order. The app reads page 3 itself and takes the chip from its own `GET_VERSION`; each frame must pass `isType2FrameAllowed` (`write` list: reads, `GET_VERSION`, `PWD_AUTH`, `A2` to user and config pages). Page 3 is written only while it reads `00000000`. Permanent-lock frames are refused until the device-credential hold fetch exists. Reply `tagCommand{id, session, responses, refused?:'APDU_REFUSED'}`; a one-byte answer other than `0A` stops the run. A tag lost mid-run sends the responses so far (no `refused`), then `tagLost`.
- `tagWrite{id, session, ndef, lock}` (Types 3, 4, 5; not Type 2): `Ndef.writeNdefMessage` (or `NdefFormatable.format` on a blank tag), then `Ndef.makeReadOnly` for `lock:'permanent'` (refused with `UNSUPPORTED` before anything is written until the hold fetch exists), then a read-back. The earlier `NfcA`/`IsoDep` connection is closed first. Reply `tagWritten{id, session, tag}` (`tag` is the read-back: first Text or URI record only) or `tagWriteFailed{id, session, code}`: `TAG_READ_ONLY`, `TAG_TOO_SMALL`, `TAG_LOST` (also ends the session, `tagLost` follows) or `UNSUPPORTED` (Type 2, a read session, a bad record, a record over 1024 bytes). A record over 1024 bytes is refused, never truncated.
- `B` records are TNF 5 with an empty type; the base64url value is decoded to the payload. `T` records are UTF-8 with language `en`.
- `frames`, `responses` and records are never logged.

## External NFC readers (`nfcReaders`)

Offered when the device has USB host. Contract: `src/shared/contracts/reader-bridge.ts`. Ops `readerDiscover`, `readerPair`, `readerForget`, `readerMode`, `readerArm`, `readerApdu`, `readerCardDone`; events `readers`, `readerCard`, `readerApdu`, `readerCardGone`, `readerError`, `readerModeSet`. ACS readers (USB vendor 0x072F) over CCID; the built-in NFC reader stays a peer on its own ops.

- `readers{readers}` is the full list (at most 4, `transport:'usb'`, `mode:'app'`, `pinned:false`), sent on hello and when a reader's state changes, debounced 200 ms. A reader that went away stays listed as `disconnected` until the app is paused. The id is `r-` plus 8 hex of SHA-256(install salt, serial); `label` keeps 4 characters of the serial. A reader that has no permission yet is `needs-permission` and the system prompt is shown once per attach.
- `readerArm{reader, intent}` names the allow-list for the reader's card sessions. `read` is every reader's default. `write` and `program` need `hold` and an `expiresAt` in the future and within 5 minutes, else `readerError{reader, code:'APDU_REFUSED'}`. At most one reader is armed `write` or `program`: arming another disarms the first. An unknown reader answers `READER_NOT_FOUND`. The intent is read at each APDU, so an expired hold drops to `read` mid-session. A `program` arm ends with its card session. `lock` only narrows the verified hold's. Feature `readerHold` (A11): an armed `write` or `program` hold reads the card's UID with the reader's own `FF CA 00 00 00` when the card arrives, fetches the hold for that UID as for `tagHold`, and answers `readerHold{reader, session, intent, lock, expiresAt}` or `readerHoldFailed{reader, session, code}`. Until it verifies the arm is `read`; a refused hold drops the whole arm, its `lock` included. The same holds for the reader that has no UID (`HOLD_UNVERIFIED`). A `readerArm` with `session` names the card session to verify now and answers `SESSION_NOT_READ` (and drops the arm) when it is not that reader's live, not yet upgraded session. Steps after the verified window are `readerApdu{refused, code:'HOLD_EXPIRED'}`. G-8 and the end-on-refusal rule apply as for tag sessions: under `read` or `program` every refusal ends the card session (`readerCardGone`), the hold window first; `tagBlankLift` covers `readerHold` sessions. `hello`, pause and a renderer loss reset the arms.
- `readerCard{reader, session, atr}`: one session per held card, one reader at a time per card. A card held still is one session. `readerApdu{id, session, apdus}` is checked against `test/vectors/reader-allow-list.json` for the reader's intent and relayed in order; the reply is `readerApdu{id, session, responses, refused?, code?}`, exactly one per op, a stale session included. The shell reads GET_VERSION and page 3 itself before a `write`, and refuses a format write to a page 3 that is not blank. Escapes and key loads are never relayed.
- `readerCardDone{session}` powers the card off; the next session waits for removal. The app ends a session itself after 10 s without a page message (`readerCardGone`).
- A reader unplugged mid-command ends the card: the pending `readerApdu` carries `code:'READER_DISCONNECTED'`, then one `readerCardGone`. A card lost mid-exchange carries `CARD_LOST`.
- A reader that reappears within 2 s with the same ATR on it is the card already read, not a new one, until it is removed.
- `readerDiscover` and `readerPair` (Bluetooth) answer `readerError{id, code:'READER_UNSUPPORTED'}`. `readerMode` answers `readerModeSet{ok:false}`: the app does not switch a reader's interface mode. `readerForget` closes the reader until it is plugged in again.
- When the page requests `tagReadRecord`, an ACR1555U in `ready` or `card` state reports `recordReads:["tagReadRecord"]`. This lets the page retain the compact Type 2 record from the existing CCID reads. The USB slot negotiates independently of built-in NFC. It never advertises `tagReadE105`.
- `passThrough` is true only for an ACR1555U with firmware 1.3.1 or later. Without it the shell sends no `FF 00 00 00` frames and the chip stays `unknown`.
- `apdus` and `responses` are never logged or put in crash reports.

## Scan gate (v2 addendum)

- `hello` may carry `features:string[]`. The web sends `['scanAck']` when it
  posts `{version, op:'scanAck', id}` as soon as it receives a native `scan`.
- The app advertises `features:['scanAck']` as a top-level field of `ready` and `capabilities`, outside `capabilities`. The web sends `scanAck` only when it saw it.
- The app answers every `hello` with `ready` (current snapshot), also a repeat
  one on the same page. The version and features are those of the latest
  `hello`.
- With `scanAck` the app holds the next scan only until the ack, at most 2 s,
  and sends no `timeout` after that. Without it, the app holds until `result`
  (15 s, then `timeout`) as before.
- The app drops the same payload from the same source within 1500 ms. A tag
  read the web asked for with `tagRead` is never dropped. There is no scan
  queue: a read arriving while the gate is held (waiting for the ack) shows
  "Finish the current scan first." and is not forwarded. Queuing happens in the
  web page, not here. Up to 16 acknowledged reads await their verdict.
- Additive event `{event:'busy', id?:string}`: a `tagRead` (with its `id`) was
  refused because a read is in flight, or the scan queue is full. It does not
  cancel the pending check. A web that does not know `busy` ignores it.
  `cancelled` keeps its meaning: the read ended without a result.

### `scanSettle` (additive, still v2)

- Both sides list `scanSettle` in `features` (web in `hello`, app in `ready` and
  `capabilities`). The web sends the ops below only when the app listed both
  `scanAck` and `scanSettle`. `android/web/reader-client.js` (third-party
  adapter) does not list it and never sends them.
- `{version:2, op:'revise', id, outcome:'accepted'|'rejected'|'error'}`: a
  correction to a read that already got `result`. The status line changes only
  when `id` is the read delivered last and the latest one answered. No buzz, no
  gate change.
- `{version:2, op:'dropped', id, reason:'duplicate'|'replaced'|'closed'}`: the
  page ended the read without a verdict. The app releases the id once and, only
  when it is the read delivered last, shows "Already scanned", "Skipped" or the
  idle text. An unknown reason reads as `closed`. No buzz.
- Status text is written only for the read delivered last. A `result`,
  `revise` or `dropped` for an older id finishes silently; unknown or already
  released ids are ignored.
- Every `hello` resets the gate and the delivered and answered ids, and records
  whether the page listed `scanSettle`.
- When the page listed `scanSettle` it buzzes itself (a v2 `haptic`) and the app
  adds no native buzz on `result`. For a page without it the app keeps its
  100 ms buzz on `result`.

### Scan engine limits
Vendor broadcasts come from another app, so the receiver is exported. On API 34 and up a broadcast whose sender package is known and not the vendor's is dropped. Older versions, and vendors with no known package, cannot be checked. On a door device an untrusted app can still forge reads or block scanning by using up the rate limit or holding the scan gate. Managed fleets should block side-loading.

## Receipt acknowledgement (`scanAck`, additive, still v2)

A read used to hold the native gate until its verdict, so a second read during review was dropped silently. The web now acknowledges receipt separately.

| Direction | Message |
|-----------|---------|
| Web → app | `{version:2, op:'hello', versions:[1,2], features:['scanAck']}` |
| Web → app | `{version:n, op:'scanAck', id:string}` |

- Both sides advertise, and acks happen only when both do. The app lists `features:['scanAck']` as a top-level field of every `ready` and `capabilities` event, beside `capabilities`, never inside the snapshot (the web validates the snapshot strictly). The web sends `scanAck` only after the app advertised it, so an older app never sees the op. An older web ignores the extra event field and keeps the snapshot.
- `features` is an optional array of names (at most 32, each at most 32 characters). Each side ignores names it does not know, so this is not a version bump. The web lists older features first, because shipped Android apps keep only the first 8: the wire stays v2 and a v1 or older app sees an extra `hello` field it ignores.
- On every valid `scan` event, when the app advertised `scanAck`, the web posts `scanAck {id}` at once, before any verdict, then sends `result` as before. It sends the ack with the negotiated version.
- If the web advertised `scanAck`, the app's gate holds only until the ack, at most 2 s. After that the gate is free and the app shows "Verifier did not respond. Scan again." (no `timeout` event). The verdict is matched to its `id` later without blocking further reads. A read that arrives while the gate waits for an ack shows "Finish the current scan first."
- If the web did not advertise it, the app keeps the old behaviour: one read holds the gate until its `result` or 15 s.
- The web owns a read that arrives during review or while a result shows: the loop holds it (review), queues it (checking, result) or answers with a chip, and says so on screen. A read the page cannot take (not started, blocked) shows a notice and gets `result` `error`.
- An app that does not advertise `scanAck` gets today's behaviour: no ack, gate held until the verdict.

## Shell features (additive, still v2)

Features are `nativeSignIn`, `shell`, `insets`, `crashReports`, `displays`, `lockTask` and `brightness`. Each side sends a feature's messages only when both listed it. Shapes are in `src/shared/contracts/native-shell.ts`. The shell appends `PassBookStaff/<version> (<ios|android>)` to the WebView user agent. New state travels in events, never in the capability snapshot.

| Feature | Message |
|---------|---------|
| `nativeSignIn` | Web to app `{op:'signIn', id, next, stepUp?:true, prompt?:'login'}`; app to web `{event:'signInEnded', id, outcome:'cancelled'|'failed'|'unavailable', code?:'NO_BROWSER'|'STATE_MISMATCH'|'LINK_UNVERIFIED'}`. Success navigates instead of sending an event. `next` is an in-app path outside `/auth`. The app lists `nativeSignIn` in `ready` and `capabilities`; a page that did not list it gets no sign-in. |
| `shell` | Web to app `{op:'openSettings', id, target:'app'|'shell'|'camera'|'bluetooth'|'nfc'}` (`shell` is the native reader settings) and `{op:'openWindow', id, kind:'admin'|'customer', path}`; app to web `{event:'shellResult', id, ok, code?}`. |
| `insets` | App to web `{event:'insets', top, right, bottom, left, ime}` in CSS px, after `ready` and on change. Android only. The shell pads itself for the system bars and the keyboard only when the page does not list `insets`; when it does, the page owns the padding. |
| `displays` | App to web `{event:'displays', deviceKind:'phone'|'foldable'|'tablet', regions:[{id:'main', kind:'inner'|'cover', width, height, available}]}` in CSS px, after `ready` and on change. `outer` (`rearArea`, Android 14+ rear display through `WindowAreaController`, listed only where the device offers it; `available:false, reason:'notOffered'` while it cannot be used) and `external` (`presentation`, one `DisplayManager` presentation display, listed only while connected) follow `main`; each size is the display's own, in CSS px. Web to app `{op:'assignDisplays', id, assign:{outer?, external?}}` is a full mapping (a region left out goes off) and answers `{event:'displaysResult', id, ok, code?}`: `UNSUPPORTED_ROLE` for any role but `customer` or `off`, `REGION_UNAVAILABLE` for `customer` on a region that is not listed or not usable, `UNSUPPORTED` for a bad shape or another region. A refusal applies nothing. A role opens a second WebView (`PassBookCustomerDisplay` only, no `PassBookNative`, navigation limited to the bridge origin) on `<origin>/scan?display-role=customer&region=<id>`. `{op:'displayPost', region, message}` (at most 16384 bytes, `DISPLAY_MESSAGE_MAX_BYTES`; the inbound bridge message may be up to 17408 UTF-8 bytes, 16384 plus the envelope, as on iOS) reaches that region's page as `PassBookCustomerDisplay.onmessage({data:<JSON string>})`, and is dropped without a reply when the page is not loaded. A removed display, a role set to `off`, an ended rear session or a main page reload closes the surface and forgets its role; assign again after the next `displays`. Posture and hinge travel in `capabilities.layout` `{posture:'unknown'|'folded'|'unfolded'|'half-folded', division:{x,y,width,height}|null}` in CSS px, resent whenever they change. `division` is present only when the fold separates; width or height is 0 for a non-occluding fold; `folded` means only the cover display is in use. |
| `crashReports` | App to web `{event:'crashReports', reports:[{id, kind:'crash'|'hang'|'webContent'|'anr'|'oom'|'native', at, appVersion, os, detail}]}` after `ready`, at most 20, `detail` at most 200 characters, codes only. Web to app `{op:'crashReportsAck', ids}` once `POST /scan/device/diagnostics` succeeded; the app drops acknowledged reports. |
| `lockTask` | Web to app `{op:'lockTask', id, on}`; app to web `{event:'lockTask', id, on, ok, code?:'NOT_PERMITTED'|'UNSUPPORTED'}`. Listed only for a Scanner or Operator profile where the EMM allowlists the app (`isLockTaskPermitted`). When the allowlist or the profile changes while the app runs, the shell re-sends `capabilities` (with `features`) on resume and on a profile change. A managed `dedicated` shell also locks by itself once a device-mode read confirms the type (start, after pairing, on resume; never while a wipe is owed; a lock that was still stopping after a Kiosk-to-staff change is retried 600 ms later), and refuses `on:false` with `NOT_PERMITTED`. `on:true` calls `startLockTask()`; the app never falls back to screen pinning (staff pin through the OS, reported by `lockChanged`). `NOT_PERMITTED`: untrusted page, a locking profile (the router answers it first), or a device that is not allowlisted; `UNSUPPORTED`: the OS refused. `on:false` ends only a lock this op started (persisted, so it survives a kill; a lock the OS dropped is forgotten on resume). The lock also ends when a read says the credential is gone (unpaired or removed) and when the shell stops being able to lock. A Kiosk, Customer or Monitor profile takes a held lock over and nothing here ends it. `lock` reports `lockTask` through `lockChanged` about 500 ms after a change. |
| `brightness` | Web to app `{op:'brightness', id, level:number|null, rampMs?}` (level 0.05 to 1, clamped; `rampMs` integer 0 to 5000); app to web `{event:'shellResult', id, ok, code?:'UNSUPPORTED'}`, one per op, echoing `id`. Listed only when the profile owns the backlight (Customer, Monitor, Kiosk) and the origin is trusted; `NOT_PERMITTED` is the router's. Only the window's `screenBrightness` changes (`max(0.05, level ** 2.2)`), at most 30 steps a second, latest op wins. `level:null` ramps to the system level (`Settings.System.SCREEN_BRIGHTNESS`, inverse curve) then sets `BRIGHTNESS_OVERRIDE_NONE`; with no override it does nothing. Animator scale 0 applies at once; so does an unreadable, wider-than-255 (clamped to [0,1]) or adaptive-mode system level (no ramp: the first ramp starts at the target and `null` releases at once). Reset, page start, renderer loss and destroy restore and forget the level. Pause restores (only when an override is set); `brightness` is the one op the router passes while paused: the handler keeps the level, answers ok and reapplies it on resume, the latest one winning. Every other op is still dropped while paused. A page that is not `/scan` gets no reply (the page times out, nothing latches), never `UNSUPPORTED`. |
| `deviceMode`, `power` | Web to app `{op:'deviceMode', id}` is a hint to read now; the shell decides from its own `GET /api/v1/scan/device/type` on the app origin with the device cookie (https, never the local origin, no redirect, no cache) on every main-frame load, on foreground and every 5 minutes. App to web, to the `/scan` main frame only: `{event:'deviceMode', id?, ok, type?, configEpoch?, suspended?, lock, lockSupport, code?}` (`lock` none, pinned or lockTask from the OS; `lockSupport` auto, manual or none; codes `UNSUPPORTED`, `NO_CREDENTIAL`, `READ_FAILED`, `UNKNOWN_TYPE`, `LOCK_FAILED`), `{event:'lockChanged', lock, lockSupport}` when staff pin or unpin, and `{event:'power', pct?, charging?, thermalState?}` at most once a minute, at once when the heat state changes, and once when the page opens its channel (`pct` and `charging` are absent with no battery reading); `thermalState` is `nominal`, `slow` (thermal status severe) or `off` (critical and above), absent below API 29. Customer, monitor and kiosk lock the shell: screen always on, bars hidden, secondary displays off, only `/scan` loads, and only the allow-listed ops run; any other op answers `shellResult {ok:false, code:'NOT_PERMITTED'}` before a handler sees it. A release wipes the device cookie and site data (verified), then clears the stored identity, ends the lock and loads the `/scan` pairing screen. A lost credential wipes the same way but keeps the lock and the identity. A wipe still owed is persisted: a restart wipes it before the first load, and no page loads, reloads or opens by link until it is verified; the native error view with Reload retries it. A locked device also refuses the browser route and the file chooser. A `type` read that carries `replaces` equal to the locked `deviceId`, with the locked `orgId`, rebinds the stored identity to the read's device (type and epoch from the read) and keeps the lock; any other mismatch keeps the lock and wipes, an `unauthorized` read never rebinds. After a rebind the read is the new device's own: the server's type decides the lock as in an in-place type switch (kiosk and customer stay locked; scanner or operator release it with no wipe). A read requested before a rebind is dropped. |

### Crash reports (`crashReports`, Android)

`DiagnosticsHandler` advertises `crashReports`. On each start it reads `ActivityManager.getHistoricalProcessExitReasons` (API 30+) and the uncaught-exception record, reduces them to the contract's shape and queues them in `files/crash-queue.json` (20 at most, oldest dropped, one id per exit timestamp, the newest queued exit timestamp kept so an acknowledged exit is never read again). After each `ready`, for a page that listed `crashReports`, it sends every pending report; `crashReportsAck` removes the listed ids.

| Source | `kind` | `id` | `detail` |
|--------|--------|------|----------|
| Exit reason `CRASH`, `INITIALIZATION_FAILURE` | `crash` | `x<exit ms>` | `exit:crash imp:<n> status:<n>` |
| `CRASH_NATIVE` | `native` | `x<exit ms>` | same form |
| `ANR` | `anr` | `x<exit ms>` | same form |
| `LOW_MEMORY` | `oom` | `x<exit ms>` | same form |
| Uncaught exception | `crash` | `u<ms>` | exception class, then up to three frames from `im.plrs.passbook.` as `Class.method#line` |

Other exit reasons (user, update, signals) are not reported. No exception message, trace text, URL or page content is read; characters outside the contract's code set become `_`. The handler chains the previous default uncaught handler after writing `files/uncaught.rec`. Below API 30 only uncaught exceptions are reported.

Deduplication differs from iOS: Android keeps an exit-timestamp watermark, iOS remembers the last 100 acknowledged ids. If `crash-queue.json` is lost, Android reads exits again from the start, so up to 20 old reports can arrive once more. The server does not deduplicate (`app-diagnostics.ts` logs and counts each report), so they count again in crash analytics.

### Shell behaviour

- User agent: the WebView user agent ends with `PassBookStaff/<version> (android)`.
- No native chrome: the shell has no header, status line or buttons. Everything on screen is the web page, apart from the load-error view.
- The screen stays on only while the page has started scanning, and not otherwise.
- Navigation: the configured origin and PassBook hosts load in the app. Any other https link opens in the browser (the Custom Tabs package, set with `setPackage` so the link does not come back here). Non-https links are refused. One routing rule covers main-frame loads, server redirects, POST requests and new windows.
- Web login: `/auth/oidc/start` is cancelled and starts native sign-in (`next`, `max_age=0` as `stepUp`, `prompt=login` kept). Any navigation to the issuer host (`id.plrs.im`) is cancelled; the issuer never loads in the app or the browser. A logout that redirects to the issuer loads its `post_logout_redirect_uri` instead when that is an in-app URL without a fragment, else `/scan`.
- A `hello` or op without `version` is read as version 1 on a `hello` and as the negotiated version otherwise. The contract has no error event, so nothing is sent back.
- Every `hello` from the main frame of the configured origin gets a `ready`, also a second one on the same page and one that arrives before the page-start callback. Trust is the frame origin the listener is registered for, not the WebView's visible URL, which lags a commit. The page does not need to list `insets` for the shell to answer.
- `nativeSignIn` is listed only while the configured origin is `https://passbook.mobile` or, in debug builds, the debug dev origin. `wallet.plrs.im` has no App Link or Auth Tab, so it gets no sign-in. A page must list `nativeSignIn` in its `hello` (iOS only checks `ready`; the contract follows Android).

### Admin plumbing (`shell`, and native-only helpers)

Android lists `shell` only while the configured origin is trusted (same rule as `nativeSignIn`). `openSettings` and `openWindow` answer `shellResult`: `UNSUPPORTED` when the asking page is not on the configured trusted origin (or the app is in the background), `NO_TARGET` when no settings screen takes the request, `PATH_REFUSED` for a bad `kind` or `path`, `NO_WINDOW` when the window cannot open. A message without a valid `id` is dropped.

- `openSettings`: `app` and `camera` open this app's system settings, `bluetooth` and `nfc` the system screens, `shell` the native reader settings.
- `openWindow`: `admin` takes `/admin` or `/admin/...`, `customer` takes `/scan` or `/scan/...`. The path is plain (at most 512 characters, no `//`, backslash, space, `#`, dot segment or `/auth`). The window is `AuxActivity`, launched adjacent where the device allows. It has no bridge and no hardware, shares the WebView cookies, loads only the trusted origin and sends other links to the browser. File chooser, dialogs, downloads and print are refused there with a toast "Open in the main window".
- File chooser, JS `alert`/`confirm`/`prompt`, downloads and `window.print()` have no feature or op. They run natively for a trusted page in the foreground; any other page is cancelled or refused. Popups are routed by the navigation handler.
- File chooser: `onShowFileChooser` gets no frame origin (WebView API 36 included), so it is gated on the main page only. Accepted platform limit.
- File chooser: the page's `accept` types and `multiple` are honoured through the system picker.
- Downloads: https from the configured origin is fetched in the app by `DownloadFetcher` (no redirects, cookie only for the app origin, refused over 100 MiB), saved to app-private cache under `downloads/<uuid>/` and handed out through the share sheet. `blob:` URLs of the configured origin are read in the page and shared through a chooser, refused over 25 MiB. File names are sanitized (bare name, no control characters, at most 100 characters, risky extensions are renamed to `.bin`).
- Internal helper (not part of the contract): the second listener `PassBookShell`, restricted to the configured origin, takes `{t:'print'}` and the blob chunks `{t:'blob', id, name, mime, size, seq, last, data}` (standard Base64, in order, at most 800k characters each) and `{id, error:'TOO_LARGE'|'READ'}`. It needs no `hello`. It is installed when the web surface is attached, before the first load, as a document-start script where the WebView supports it.

### Sign-in (`nativeSignIn`)

1. On `signIn` the shell makes a verifier `V`, a state `S` and a binding `B` (random, base64url), sets the cookie `__Host-wallet_native=B` (Secure, HttpOnly, Lax, no Domain, `Max-Age` 600 s, not flushed to disk) in the WebView, and opens `/auth/native/start?challenge&state&platform=android&bind&next` on the active trusted origin in an Auth Tab (redirect host and `/auth/native/return`). Without Auth Tab support, or on the debug dev origin, it opens a Custom Tab. With no browser it ends `unavailable` with `NO_BROWSER`.
2. The browser returns `/auth/native/return?code&state`: through the Auth Tab result, or as a verified App Link to `onNewIntent` (this needs `launchMode="singleTask"`).
3. The state is compared in constant time and used once. A return whose state does not match, whose `code` is malformed, or that repeats `code` or `state` is ignored and logged by code; it does not end the pending flow. Only a state match consumes it.
4. The shell posts `code` and `V` to `/auth/native/exchange` inside the WebView, which holds `B`. The server answers with the session cookie and the page navigates. The binding cookie is cleared when the exchange page ends, or after 30 s, and on failure. If there is no WebView the flow ends `failed`.
5. Cancel, a timeout (10 minutes) or an error send `signInEnded`. A Custom Tab that closes without a return ends `cancelled` after a 1.5 s grace for the App Link to arrive, so a new `signIn` works at once. A second `signIn` while one is pending is refused with `failed`.

The code is never logged or stored. Pending state is in process memory, so a killed process loses the flow. Debug builds (`.debug` suffix) do not verify App Links, so the dev origin signs in through a Custom Tab and the unverified debug App Link.

### App Links

The manifest claims `https://passbook.mobile/scan`, `/scan/…` (also `#pair=`; `/scanner` does not match) and `/auth/native/return` with `autoVerify`. Debug builds add the dev origin without verification. A scanner link loads in the app, on a cold start or `onNewIntent`. A pairing link only fills the Pair view: the web posts the code when the operator taps Pair, so a link cannot re-pair a paired device by itself. A sign-in return goes to the sign-in handler and is ignored unless this process started one. Any other link that reaches the activity opens in the browser. Release fingerprints are published through `APP_LINK_ANDROID`.

### Managed configuration

`res/xml/app_restrictions.xml` declares two keys. Each value is checked against PassBook hosts (https, default port, no user info); an invalid value is dropped and the saved setting stays.

| Key | Meaning |
|-----|---------|
| `startUrl` | Start URL, no fragment. Overrides the saved one on each launch without writing it. |
| `pairUrl` | `https://<PassBook host>/scan#pair=<code>`. Opened once per distinct value. |

## Backend obligations

For Apple VAS, use the matching pass encryption private key to decrypt the cryptogram using the VAS ECDH/KDF/AES-GCM scheme. Validate the authenticated payload and timestamp, and map its opaque credential to the expected tenant and pass. Reject replayed cryptograms according to your policy; perform redemption/check-in changes atomically. Neither the Android `source` field, its request nonce, nor the reader timestamp authenticates a genuine reader or proves a fresh tap to the server.

Authenticate the operator/device and enforce its tenant, venue and operation permissions on the server. Pass identifiers and cryptograms must not enter access logs or analytics. Do not send download links, Apple web-service tokens or pass-signing keys as scan credentials. The web verifier's own authentication and authorization remain required.

Only the configured exact HTTPS origin and main frame can use the bridge. In-app navigation is limited to that origin and PassBook hosts (`passbook.mobile`, `wallet.plrs.im` and their subdomains); any other link opens in the browser. Every subdomain of those hosts is trusted, so none may serve user-controlled content. The identity provider never loads in the reader: sign-in runs through the native flow. Settings open on press and hold; saving a different origin asks for confirmation naming it, clears cookies, storage and cache, and rebinds the bridge to the new origin. NFC stops and pending results are invalidated on navigation. Other origins never receive the bridge. Test your actual OIDC/passkey flow on the P400; WebView identity-provider support varies. Bridge origin checks do not protect against an XSS in the trusted verifier itself.

Scanner broadcasts are untrusted input from local apps, just like keyboard entry. They grant no extra authority. Install only trusted apps on managed readers.
