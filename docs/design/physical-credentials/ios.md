# iOS reader integration

**Decision.** Use one foreground `NFCTagReaderSession` for the selected task on a capable iPhone. Prefer the per-session discovery configuration available on iOS 26.4 and later. Keep the current iOS 17.4 deployment floor for supported legacy routes. For continuous duty or an iPad without tag reading, use a separate [USB PC/SC station](desktop.md) unless an iOS accessory has independently qualified.

The ordinary distribution path uses [standard Apple Developer Program enrollment](https://developer.apple.com/programs/enroll/), provisioning and [Core NFC tag reading](https://developer.apple.com/documentation/corenfc/building-an-nfc-tag-reader-app). Check [supported capabilities](https://developer.apple.com/help/account/reference/supported-capabilities-ios/) on the signing team. Basic identification and a Type 4 read for the hosted SUN verifier need no ACS framework, accessory manufacturer agreement or Apple payment entitlement. Keep the existing NDEF declaration for this scope. [Java Card, DESFire EV3 and dual cards are on hold](hardware-hold.md). Their multi-application plist, routing and tests below are conditional research. Do not add these identifiers to the shipping reader.

## Proposed customer handoff on iPhone and iPad

The native app hosts the shared [scanner and Kiosk](reader-architecture.md) in `ios/PassBookScanner/ScannerViewController.swift`. Keep [customer consent](customer-consent.md) in that trusted main-frame `/scan` surface. A code scan, Basic ID, verified TrueTag and successful Core NFC checkmark all end at presentation. None authorizes the holder's account. An iPad serving a Kiosk can present a request reached through a supported camera or lookup journey without any NFC peripheral.

| Boundary | Required behavior |
| --- | --- |
| System sheet → customer | Finish the read, release the lease and wait for the Core NFC sheet to dismiss before exposing either action. Block a late tag callback or a touch that started on the previous screen. Do not hold the card while the holder reviews the request. |
| Handheld or desk | Select regular or 180° presentation before handing over. Apply facing to the whole web interaction within the safe area, including idle warnings. Keep the OS, camera, accessory screen and operator layout unchanged. On a geometry change, cancel any in-progress touch and restore focus to the heading. Verify both directions with VoiceOver and enlarged text. |
| Native Kiosk | Keep Lobby upright and reuse its guest panel. On main, `DeviceModeController.applyPersisted` precedes page load. `DeviceModeController.foreground` refreshes the native device state. Observe actual Autonomous Single App Mode, Guided Access or no lock as described in `ios/BRIDGE.md`. If the deployment requires a lock and none is active, stop the unattended flow. Never relax `native-device-policy.ts` to open sign-in, a second web view or a write job. |
| Loss of control | Extend the existing `ScannerViewController` notification handling to obscure customer and staff content before app switching. A transient loss of active state caused by Core NFC during capture is distinct from an interrupted customer decision. On hide, background entry, page replacement or pairing change, clear the shared interaction and its inputs. Restore only a neutral surface. Query any uncertain decision on an authorized channel by its original ID. |

Use the [consent protocol](consent-protocol.md) to verify who may answer. Where the shared session lacks that authority, the customer uses their own signed-in device. A previous refusal goes privately to the desk without a repeat prompt or staff badge override. Never send the request, decision or Person data to `CustomerDisplayHandler`, the NFC alert message, a bridge diagnostic or a restoration snapshot.

**Manager at this iPhone.** Keep the [existing Call manager control](on-device-manager.md) in the shared scanner. End the guest session before the manager's separate badge read. After PIN verification start a new, visibly armed customer session for that one staff case. Cancel or invalidate it on lock or background. Return to the original operator or clean Lobby before offering a reset question. Do not feed a cached NDEF or delayed delegate response into either new session.

## What the app does today

Paths are under `ios/PassBookScanner/` unless specified. This is a source review of `06cb6d6fc1` and fetched main `0cea716cf5`.

| Path | Existing behavior |
| --- | --- |
| `ios/project.yml`, `Info.plist`, `PassBookScanner.entitlements` | Deployment target 17.4. The plist names NDEF DF `D2760000850101` only, FeliCa system codes `12FC` and `FE00`, and an NFC usage description. The supplied build declares `NDEF` and `TAG`. Main declares `TAG` only. |
| `BridgeFactory.swift`, `TagReadHandler.swift`, `ScannerHardware.swift`, `TagReader.swift` | Foreground v2 `tagRead` validates the request and timeout, rejects a busy reader and opens one system sheet. The session polls ISO 14443, ISO 15693 and ISO 18092. When exactly one tag is present, it connects, calls `TagProbe.describe`, sends a result through `ScanHandler.sendTagScan` and invalidates the session. |
| `TagProbe.swift`, `TagRecordParser.swift` | `basics` maps DESFire and ISO 7816 to ISO-DEP, normalizes other families and exposes `NFCNDEFTag`. `describe` probes the chip and calls `queryNDEFStatus` then `readNDEF`. It returns the first usable well-known text or URI, up to 1,024 decoded UTF-8 bytes. A read error can leave only a UID. `secureChip` and `isSecure` are conservative write guards, never evidence of authenticity. |
| `ScanHandler.swift`, `NFCReader.swift` | In the supplied checkout `nfcRead` uses `NFCNDEFReaderSession`, returning a record without UID. In main `ScannerHardware.readNFC` takes the tag reader on v2 when usable. The legacy record-only path itself uses a tag session. This matters for TrueTags whose server record requires presentation of a fixed UID. |
| `TagSessionHandler.swift`, `TagSessionMachine.swift`, `CoreNFCTagSession.swift` | The held-tag path also calls `TagProbe.describe` before delivering a `CoreNFCHeldTag`. Its `transceive` already preserves data and both status bytes for ISO 7816 and DESFire. `ApduAllowList.swift` limits existing page relay commands. |
| `TagWriteHandler.swift`, `CoreNFCTagWrite.swift`, `TagSessionMachine+Write.swift` | Type 2 uses restricted raw frames. Other supported tags use NDEF writes, lock policy and read-back. Main adds `HoldVerifier.swift`, `TagSessionMachine.upgrade` and `TagSessionMachine+Lift.swift` for device-verified holds and a bounded factory keying exchange. |

The code in main has distinct feature and format gates. `ScannerHardware.nfcFormats` lists `ndef` and optionally `tag-uid`. The web's `src/web/scan/platform/key-runtime.ts` (`builtinKeyReady`) and `src/web/scan/tag-job/caps.ts` (`buildCaps`) require the format `tag-write`. A handler advertising the feature `tagWrite` does not supply that format. Do not mark built-in keying ready until a release shell's actual capability snapshot survives the page parser and enables the job. The design preserves read-only assignment independently.

The Kiosk entry point has a separate input gap. In fetched main, `src/web/scan/kiosk/screens/use-kiosk-input.ts` accepts a camera code, keyboard wedge or Web NFC link. It does not call `TagReadHandler` or deliver a UID-only read. Qualify a proposed Kiosk-specific typed read and server evidence path before offering native NFC there. Keep the existing input methods available under their own policies. Never send a failed protected read to the link parser.

## Build and discovery contract

The app must have the [NFC Tag Reading capability](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.nfc.readersession.formats), `TAG` in its signed `com.apple.developer.nfc.readersession.formats`, and nonempty `NFCReaderUsageDescription`. Check the signed archive and `NFCTagReaderSession.readingAvailable` at runtime. Handle a session-start failure even after the hardware check. Keep `ios/scripts/check-archive.sh` aligned. [NFCNDEFReaderSession](https://developer.apple.com/documentation/corenfc/nfcndefreadersession) remains useful for an NDEF-only task. It provides no general application routing contract.

The following lab configuration is on hold. A reopened study would need an assigned namespace before distribution. The DESFire name assumes the exact card routes an ISO SELECT there. Some configurations also need a distinct vendor engine AID.

```xml
<key>com.apple.developer.nfc.readersession.iso7816.select-identifiers</key>
<array>
  <string>F050424B0101</string>
  <string>F050424B0201</string>
  <string>D2760000850101</string>
</array>
<key>com.apple.developer.nfc.readersession.felica.systemcodes</key>
<array><string>12FC</string><string>FE00</string></array>
```

1. Apple [selects ISO 7816 applications in declaration order](https://developer.apple.com/documentation/corenfc/nfciso7816tag) and reports the first successful selection through [`initialSelectedAID`](https://developer.apple.com/documentation/corenfc/nfciso7816tag/initialselectedaid). A generic ISO card with no match may never reach the delegate. No callback means no decision. A matching NDEF DF can cause a DESFire tag to appear as `NFCISO7816Tag`, as [Apple documents](https://developer.apple.com/documentation/corenfc/nfctagreadersession). Handle both forms.
2. For iOS 26.4+, construct [`NFCTagReaderSession.Configuration`](https://developer.apple.com/documentation/corenfc/nfctagreadersession/configuration) with the approved subset in tested order. [Unknown entries are dropped and an empty list selects all declarations](https://developer.apple.com/documentation/corenfc/nfctagreadersession/configuration/iso7816selectidentifiers). Validate inclusion and order in the signed app before starting. Refuse empty ISO plans when that would widen discovery. Omit `.iso14443` for an exclusively ISO 15693 or FeliCa task. Subsetting controls discovery. It does not enforce authorization.
3. On 17.4 through 26.3 the general session has a static list. Qualify cards against its entire order, including failed SELECTs. A venue needing a different first command must use a restricted build, a supported newer device or a dedicated reader. A retap with the same incompatible first command will fail again. Never include PIV, FIDO, payment network or issuer management AIDs in the membership app. A separately distributed purse-capable client may include the lab purse DF `F050424B0102` and restrict discovery by purpose on 26.4+. Require a side-effect-free SELECT even there.
4. After connecting, adopt an allowed preselection only when the driver can negotiate safely without the missing initial FCI. Otherwise issue an idempotent explicit SELECT with a tested form, or request a qualified fresh-field route. [`sendCommand` checks SELECT by DF name against the plist](https://developer.apple.com/documentation/corenfc/nfciso7816tag/sendcommand%28apdu%3Acompletionhandler%3A%29). Refuse undeclared targets. For `.miFare(.desfire)` use [`sendMiFareISO7816Command`](https://developer.apple.com/documentation/corenfc/nfcmifaretag/sendmifareiso7816command%28_%3Acompletionhandler%3A%29) for the approved wrapped DESFire route. Require a distinct qualification for raw family commands.

## Proposed Swift boundary

Add `CredentialHandler.swift` in `BridgeFactory` and a single `CredentialSession` owner for `ScannerHardware`. Factor the connection callback out of `TagReader` and `CoreNFCTagSession`. Deliver the connected tag **before** `TagProbe.describe`, chip version requests or NDEF status checks. The existing `HeldTag.read` assumes a `TagReadResult`. Introduce an internal connected channel without this assumption. Keep the current adapter wrapping it for legacy writes.

```swift
// Proposed interfaces and control flow. Framework I/O stays on the session queue.
protocol ConnectedCredential {
    var initialAID: String? { get }
    var technology: Technology { get }
    func exchange(_ command: ApprovedCommand) async throws -> CardResponse
}

func open(_ plan: ReaderPlan) throws -> NFCTagReaderSession {
    try plan.validateDeclaredIdentifiers()
    if #available(iOS 26.4, *) {
        let configuration = NFCTagReaderSession.Configuration(
            pollingOption: plan.poll,
            iso7816SelectIdentifiers: plan.discoveryAIDs,
            feliCaSystemCodes: plan.systemCodes)
        return NFCTagReaderSession(configuration: configuration,
                                   delegate: self, queue: ioQueue)
    }
    guard plan.supportsStaticOrder,
          let session = NFCTagReaderSession(pollingOption: plan.poll,
                                            delegate: self, queue: ioQueue)
    else { throw ReaderFailure.unsupported }
    return session
}

func connected(_ channel: ConnectedCredential, lease: Lease) async throws {
    try owner.requireCurrent(lease)
    let route = try policy.route(technology: channel.technology,
                                 initiallySelected: channel.initialAID)
    let result = try await executor.run(route, channel, lease)
    try owner.requireCurrent(lease)
    finishOnce(result, lease)
}
```

The app constructs `ApprovedCommand` internally from the current protocol step. Keep the session and delegate alive, confine framework objects to their serial queue, copy immutable response bytes into the executor and marshal UI changes to the main actor. Preserve the full status word. Treat transport exceptions separately from card refusal. Keep `91AF` chaining inside the DESFire driver. The page never receives a raw transceive method for these profiles.

| State | iOS transition |
| --- | --- |
| Ready → polling | Explicit staff action opens the sheet. Check page trust, current scanner owner, foreground state, signed intent and deadline. Main's `TagReadHandler` accepts at most 60,000 ms. Use a shorter task deadline and respect system invalidation. |
| Polling → connected | Zero or multiple targets means “Hold one card.” Release previous references and repoll. Treat a failed connection as loss. |
| Connected → selected | The route consumes the initial AID and allowed commands. An NDEF selection for TrueTag may read the dynamic message once. Preserve the observed UID, random flag and evidence. Only the verifier assigns assurance. No NDEF convenience call during secure messaging. |
| Selected → committed or pending | Keep the field only for the planned bounded exchange. Finish read-only evidence promptly. On a write, journal before dispatch. If confirmation needs the phone UI, end the sheet. An unchanged server-only choice can finish within proof validity. A new RF operation, expired proof or changed terms require fresh proof. |
| Any → invalidated | `didInvalidateWithError`, page replacement, session timeout or actual background entry releases the lease. Ignore callbacks for previous generations. Before possible commit, cancellation ends the flow. After possible commit, retain pending state. The system sheet alone may resign active. |

Only one Core NFC reader session can be active system-wide. Apple's [session overview](https://developer.apple.com/videos/play/wwdc2017/718/) describes a 60-second reading window. Do not promise that entire interval or background operation. [`restartPolling(configuration:)`](https://developer.apple.com/documentation/corenfc/nfctagreadersession/restartpolling%28configuration%3A%29) invalidates old tags and applies the override for that restart. A subsequent plain restart uses the original configuration per iOS 27.3 SDK `CoreNFC.framework/Headers/NFCTagReaderSession.h`. Reapply the prepared subset every time. An invalidated session needs a new instance. Repolling does not establish that a combined chip actually lost power.

**Event mode.** Before opening the sheet, obtain one admission intent for the current operator, reader and event. For a SUN-only task restrict discovery to the declared NDEF DF where supported. Preserve one complete dynamic message and the observed UID, close the session promptly and submit to the authorized verifier. Do not probe VAS, write, wait for a server decision with the tag held or count a successful system sheet as admission. Core NFC can select an application or issue discovery commands internally. Retain general NDEF discovery where direct access is unproven and qualify it on each phone. Budget sheet launch and rearming separately from [fixed wired lanes](venue-speed.md).

## Enrollment and alternate transports

- **Built-in.** Use [the enrollment job](enrollment.md) for an approved assignment or claim with independent handover evidence. Main's existing key path in `src/web/scan/platform/native-key-bridge.ts` ends the program session before the fresh verification tap. A browser can initiate a request but cannot authorize a protected write. In the deferred applet design the phone would verify origin, authorization, protocol and card proof, carry a bounded package, and confirm read-back against the same application after retap. CAP loading, unrestricted GlobalPlatform management and master-key operations would remain at a controlled station.
- **BLE.** Neither inspected iOS app implements an ACS APDU transport. An optional native adapter needs [Bluetooth usage consent](https://developer.apple.com/documentation/bundleresources/information-property-list/nsbluetoothalwaysusagedescription), foreground pairing, operator confirmation and the authenticated [ACR1555U profile](desktop.md). The [ACS library guide §1.2](https://www.acs.com.hk/download-manual/14206/USR-ACS-lib-update-guide-IOS-Android-V1.01-EN.pdf) describes `ACSSmartCardIO` and `SmartCardIO` frameworks. Confirm public distribution rights, reader identity and reconnect protection before enabling. Limit enrollment to proof and activation until a transport is separately approved for keying. A HID keyboard reader stays on the wedge path.
- **Accessory terms.** [Apple's MFi FAQ](https://mfi.apple.com/faqs/) excludes ordinary BLE-only and standard USB device-class accessories that use no licensed technology, subject to its stated exceptions. An implementation using [Core Bluetooth](https://developer.apple.com/documentation/corebluetooth) alone does not require iAP2. An accessory implementing iAP2 needs the corresponding MFi coverage. Verify the actual transport and every SDK's terms separately. Where authentication material or rights require private access, disable that option and retain built-in NFC.
- **USB-C.** Treat as an evaluation route. Apple's [PIV and USB CCID integration](https://support.apple.com/guide/deployment/use-a-smart-card-on-iphone-and-ipad-dep8b8c8927a/web) establishes OS support for compatible combinations. [CryptoTokenKit](https://developer.apple.com/documentation/cryptotokenkit/tksmartcardslotmanager/default) discusses a smart-card entitlement. The installed iOS 27.3 SDK's `CryptoTokenKit.framework/Headers/TKSmartCard.h` qualifies that restriction for macOS and describes the iOS manager as accessible. Verify on the exact signed distribution build, adapter and power source that the slot appears, an exclusive session opens, application commands pass and removal ends it. No USB reader service exists in this app.
- **Wallet.** `ScannerHardware` reports `vas.available = false`. [Core NFC VAS](https://developer.apple.com/documentation/corenfc/nfcvasreadersession) requires separate Apple permission. [ProximityReader loyalty acceptance](https://developer.apple.com/documentation/proximityreader/accepting-loyalty-passes-from-wallet) and [Tap to Pay](https://developer.apple.com/documentation/proximityreader/payment-cards) require their approved integrations. [Payment tag sessions](https://developer.apple.com/documentation/corenfc/nfcpaymenttagreadersession) have regional restrictions. No inference of bank acceptance from ordinary tag reading is valid.
- **iPhone as credential.** This is an independent issuance project. [EEA HCE](https://developer.apple.com/support/hce-transactions-in-apps/) has eligibility and entitlement requirements. [NFC & SE Platform](https://developer.apple.com/support/nfc-se-platform) has territorial, use-case, agreement, applet review and provisioning requirements. Neither follows from the scanner's permission. Enroll a separate digital credential and preserve independent revocation and spending allocations.

## Acceptance

Exercise the main-frame handoff after a camera scan and after Core NFC dismissal. Interrupt at each decision button, end the lock during an unattended request and replace the paired device while the answer is in flight. Require one authoritative result, no visible staff content, no stale input, no prompt on a previous refusal and a clean next visit. Test a Kiosk without tag reading independently. Hardware-specific cases for paused profiles remain outside the active gate.

Extend `ios/PassBookScannerTests/{TagRecordParserTests,TagSessionMachineTests,TagSessionHandlerTests,TagWriteTests}.swift`, main's `HoldVerifierTests.swift` and `HoldSessionTests.swift`. Exercise an empty subset, undeclared AID, stale callback, multi-target report, mixed NDEF/Java card, interrupted hold, invalid MAC and cancellation with a commit outstanding. Every case must yield at most one effect.

On signed physical devices below and above 26.4, record the first on-air SELECT for each list order, the returned delegate type, status retention, field reset, time to first result, sheet cancellation, background interruption and retap recovery. Verify actual capability reports across the bridge. Include tags with a missing or malformed NDEF file, repeated SDM reads, both DESFire delegate forms and external-reader removal. A simulator cannot establish RF compatibility.
