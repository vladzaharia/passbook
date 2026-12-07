# iOS scanner

Native iPhone/iPad shell for the shared `/scan` web application. Camera decoding remains in the web scanner; native code supplies camera permission/lifecycle handling, HID wedge input reporting, an NDEF tag-read bridge, Duo posture geometry, and an optional camera-capture customer display.

## Build and run

Requires current Xcode and XcodeGen. The app targets iOS 17.4; iOS 27.1+ is required for iPhone Duo reserved-region and camera-capture accessory APIs.

```sh
cd ios
xcodegen generate
xcodebuild -project PassBookScanner.xcodeproj -scheme PassBookScanner \
  -sdk iphonesimulator -destination 'platform=iOS Simulator,name=iPhone 18 Pro' \
  CODE_SIGNING_ALLOWED=NO build
```

Signed device builds need provisioning for `mobile.passbook.scanner` and your Apple Developer team. Run on physical iPhone/iPad devices to validate camera, NFC and keyboard behavior. Validate Duo folding, hinge-safe layout and outside customer display on iPhone Duo; the outside display is system-managed and only appears when it is available during active camera capture. Simulator has no camera and cannot verify this flow.

If the startup network load fails, the app reloads when connectivity returns, or tap **Reload scanner**; the overlay clears after the page loads. If camera access is denied, a dismissible card offers **Open Settings**; the scanner stays usable, and granting access in Settings reloads it.

## TestFlight

One-time setup, by the Account Holder (team `48H7CLBV8Y`):

1. Register the App ID `mobile.passbook.scanner` (Certificates, Identifiers & Profiles) with **NFC Tag Reading**.
2. Create the App Store Connect app record: My Apps, **+**, New App, iOS, bundle ID `mobile.passbook.scanner`.
3. Create an **Admin** team API key (Users and Access, Integrations, App Store Connect API). Admin lets Xcode create the
   distribution certificate and profiles. Keep the `.p8` out of the repo.
4. Create the `iOS TestFlight` GitHub environment with required reviewers. Add secrets `ASC_KEY_ID`, `ASC_ISSUER_ID`,
   `ASC_KEY_P8_BASE64` (`base64 -i AuthKey_XXXX.p8`). Add repository variable `APPLE_TEAM_ID`; optionally
   `PASSBOOK_TESTFLIGHT_GROUP`, `PASSBOOK_BUILD_NUMBER_OFFSET` (default 1000) and `PASSBOOK_RELEASE_XCODE_BUILD`.
5. Create an internal TestFlight group on the app record.

Run **Actions, iOS TestFlight** from `main` with the marketing version (X.Y.Z). It waits for a green `ci` run on the
commit, then archives with cloud-managed signing, checks the archive, uploads, waits for processing, sets What to Test
and adds the build to the group. The build number is the run number plus the offset (`.N` on re-runs); a re-run after
a completed upload skips the upload. External testers need Beta App Review.

Scripts in `ios/scripts/` (no fastlane): `build.sh` (xcodegen, archive, export), `check-archive.sh`, `version.sh`,
`secrets.sh` (key file for one command), `asc-jwt.sh` and `asc-testflight.sh` (App Store Connect API),
`select-xcode.sh`, `install-xcodegen.sh`. Local check without signing:

    APPLE_TEAM_ID=48H7CLBV8Y ios/scripts/build.sh --archive --no-sign --marketing-version 1.0.0 --build-number 1
    ios/scripts/check-archive.sh ios/build/PassBookScanner.xcarchive

`build.sh` refuses the API key outside the workflow, so only the pipeline passes `-allowProvisioningUpdates`.

## Hardware limits

- Camera: WKWebView uses the existing `getUserMedia` scanner. Native code grants capture only to the trusted `https://passbook.mobile` main frame while foregrounded.
- Reader: USB/Bluetooth HID keyboard wedges are handled by iOS and received by the web scanner. iOS reports a hardware keyboard through GameController (`GCKeyboard`) but no other HID presence; this app does not claim generic USB serial, Bluetooth SPP, or ExternalAccessory access.
- Tags (bridge wire v2): the desk **Tap to read** button sends `tagRead`. The app opens one `NFCTagReaderSession` (ISO 14443, ISO 15693, FeliCa system codes 12FC and FE00) and reports UID, tech, `uidRandom` and the first NDEF text or URI record as an `nfc-tag` scan. One sheet per read, at most 60 s, no continuous reading: iPhone and iPad are desk readers, not door readers. ISO 15693 and FeliCa tags: NDEF records only, no tag ID (their 8 byte IDs are outside the UID contract); tech is `unknown`, and a tag with no NDEF record is refused as unsupported. See `android/BRIDGE.md`.
- NFC: Core NFC reads user-started NDEF text/URI tags, `nfcRead` reads one NDEF text or URI record, and this does not read Apple Wallet passes. Apple documents Wallet VAS reading through ProximityReader/Tap to Pay with the required entitlement and PSP token; server-side verification is also needed before accepting a pass.
- iPhone Duo: UIKit preserves active and inactive reserved-region geometry. The inside keeps the camera and actionable Operator pane separate. The outside camera-capture accessory loads `/scan?customer-display=1` and shows the shared Buddy, generic status, and display-only org name/accent/logo hash. Only display branding, status and the Screen's Sound flag cross the customer-display bridge; pass/person data and credentials do not. The logo uses the authenticated scan endpoint and falls back to the org initial if unavailable.

See `PassBookScanner/PassBookScanner.entitlements` and `PassBookScanner/Info.plist` for the NDEF entitlement and privacy descriptions. Wallet VAS support remains blocked on Apple reader entitlement, PSP integration, and server-side verification.

## Owner checklist: tag reading

1. Certificates, Identifiers & Profiles: open App ID `mobile.passbook.scanner` and enable **NFC Tag Reading** (the TAG format).
2. Regenerate the provisioning profile. TestFlight's cloud-managed signing does it on the next run; for a local device build, download the new profile.
3. Install on a physical iPhone and run the device checks:
   - UID-only tag (MIFARE Classic or Ultralight): Tap to read returns the UID.
   - NDEF tag (NTAG21x, URL or text): returns the UID and the record.
   - DESFire or NTAG 424 tag: confirm whether it reads as MIFARE or ISO 7816 (the AID `D2760000850101` is in Info.plist).
   - Two tags together: the sheet says "Hold one tag".
   - A card Core NFC cannot read (ISO 15693, FeliCa) is not detected; an unsupported ISO 14443 card shows "not supported".
   - Cancel the sheet, let it time out, and background the app mid-read: the scanner page shows no stale pending read.
   - Random-ID tag (first byte `08`): `uidRandom` is true and the server refuses it.
4. Run `ios/scripts/check-archive.sh` on the signed archive; it checks the NDEF and TAG entitlements.

Unit tests need no device:

    xcodebuild test -project PassBookScanner.xcodeproj -scheme PassBookScanner \
      -destination 'platform=iOS Simulator,name=iPhone 18 Pro' CODE_SIGNING_ALLOWED=NO

## Navigation, user agent, cold start

- The web view's user agent ends with `PassBookStaff/<CFBundleShortVersionString> (ios)`; the server parses it with `parseNativeUserAgent`.
- Main frame: `passbook.mobile`, its subdomains and `wallet.plrs.im` (so its 308 is followed in place) load in the app, also for `target=_blank` and `window.open`. Other https links open in the system browser; `http://` to a PassBook host is upgraded to https. The bridge still answers only `https://passbook.mobile`.
- App-Bound Domains: not used. `WKAppBoundDomains` and `limitsNavigationsToAppBoundDomains` are deferred to a package that verifies them on a device. Release builds ship neither it nor any ATS exception; `scripts/check-release-plist.sh` builds Release for the simulator unsigned and fails if the built Info.plist has `WKAppBoundDomains` or `NSAppTransportSecurity`.
- Audio: `AVAudioSession` playback (no mixing) is active while the scanner runs, so sounds play with the ringer switch off.
- Cold start: the app colour and mark cover the web view until the page says hello or finishes loading. A non-2xx main-frame response shows Reload scanner.

### Local origin (DEBUG builds only)

Run the dev Worker with `PUBLIC_BASE_URL` set to the origin (else it answers 421 `HOST_UNKNOWN`), pair a device in a dev org, then:

    SIMCTL_CHILD_PASSBOOK_DEBUG_START_URL=http://127.0.0.1:5391 xcrun simctl launch booted mobile.passbook.scanner

A launch argument works too: `-PASSBOOK_DEBUG_START_URL http://127.0.0.1:5391`. Only `localhost`, `127.0.0.1` and `::1` are accepted, and only that one origin is allowed through navigation and the bridge. Release builds ignore it.

## Bridge behaviour

- `hello` always gets `ready` with the current snapshot, and the wire version and features come from the latest `hello` alone. Nothing is sent before the first `hello` of a page. `BridgeHandshake`, `ScanGate`, `CrashPolicy` and `NavigationPolicy` (`BridgeSession.swift`, `NavigationPolicy.swift`) are pure and unit tested.
- Scans: the same payload from the same source within 1.5 s is dropped. Otherwise every read is queued and delivered, one at a time. With the `scanAck` feature the web's `scanAck {id}` releases the gate (2 s at most); without it `result` does (15 s at most, then `timeout`). A `tagRead` while a read is in flight answers `busy`.
- The main frame stays on `passbook.mobile`; other links open in Safari. Subframes: `passbook.mobile` and Turnstile only. A WebContent crash reloads, and the third crash within a minute shows Reload scanner.
- The screen stays awake while the scanner is armed. One scanner window per app.

## Device checks

Simulator tests cannot cover these. Check on a device before release:

1. Tap to read with a tag: the verdict shows (the Core NFC sheet leaves the app inactive, not backgrounded).
2. First launch, first camera grant: the web scanner starts without a second prompt.
3. Force a WebContent crash (Safari Web Inspector, or memory pressure): the scanner reloads; three crashes show Reload scanner.
4. Leave the scanner armed past Auto-Lock: the screen stays on, and locks again after Pause.
5. Plug a USB-C camera into an iPad: it appears in the hardware list without a relaunch.
6. iPad: a second window shows "The scanner is open in another window".
7. /login inside the app: the Turnstile challenge renders.

## Distribution

Install page: <https://vladzaharia.github.io/passbook/>.

| Channel | Where |
| --- | --- |
| AltStore | Add source `https://vladzaharia.github.io/passbook/altstore/source.json` |
| SideStore | Same source, `sidestore://source?url=https://vladzaharia.github.io/passbook/altstore/source.json` |
| TestFlight | Internal and external groups, see above; public link on the install page once `TESTFLIGHT_PUBLIC_URL` is set |
| GitHub Releases | Unsigned `PassBookScanner-<version>.ipa` and `SHA256SUMS` for each `ios-v*` tag |

Tag `ios-vX.Y.Z` on main, or run **Actions, iOS AltStore** from main with the version. It archives with `CODE_SIGNING_ALLOWED=NO`, checks the archive, zips `Payload/PassBookScanner.app` and attaches the IPA to the `ios-vX.Y.Z` release. The `Apps feeds` workflow then adds it to the source.

Install: open the install page on the iPhone, tap **Add source** for AltStore or SideStore, then **Free** on PassBook Scanner. AltStore or SideStore signs the IPA with your Apple ID.

Free Apple ID limits:

- The app expires after 7 days. AltStore or SideStore refreshes it while it can reach AltServer or the SideStore VPN.
- A free account can have 3 sideloaded apps active.
- Re-signing drops the NFC Tag Reading entitlement that Apple grants to team 48H7CLBV8Y, so Tap to read may be unavailable. Camera and keyboard scanning work. Use TestFlight when you need NFC.
