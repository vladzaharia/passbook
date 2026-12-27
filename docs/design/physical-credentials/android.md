# Android reader integration

**Decision.** Keep the existing Android reader-mode lifecycle. Hand each connected card to a purpose-specific driver before the first VAS or NDEF command. Use built-in NFC by default, USB CCID where a fixed antenna is needed and managed Bluetooth only after separate qualification. The shell is written in Java. [Java Card, DESFire EV3 and dual credentials remain on hold](hardware-hold.md). Their routes, secure modules and test cases below are conditional research, excluded from active discovery and release gates.

Use [Android's public tag interfaces](https://developer.android.com/develop/connectivity/nfc/advanced-nfc) under the [standard SDK agreement](https://developer.android.com/studio/terms) on compatible phones. The normal deployment needs only NFC permission and an enabled adapter for built-in capture, plus connectivity and scanner authority for hosted decisions. A stable Basic identifier or Type 4 SUN read requires no TapLinx, ACS AAR, DESFire key or SAM. Leave vendor libraries out of the distribution. Retain the existing USB Host implementation for optional wired hardware after testing the exact model.

## Execution path in the repository

The paths below are relative to `android/app/src/main/java/im/plrs/passbook/reader/`. Both `06cb6d6fc1` and fetched main `0cea716cf5` use Java 17, minimum API 26 and target/compile API 36 in `android/app/build.gradle`. The manifest declares NFC permission and optional NFC hardware. The core `NfcController` and `ScanHandler` paths agree across revisions. The programming controls evolved on main.

| Stage | Existing path and behavior |
| --- | --- |
| Arm | `MainActivity` lifecycle, `BridgeRouter` and `HandlerRegistry` drive `ScanHandler.startStop`, `tagRead` and `resumeReader`. Foreground, page ready, settings closed and an armed format or one-shot request are required. Wire v2 accepts `tag` and `wallet-vas`, while omitted formats retain the VAS default. A one-shot tag request lasts at most 60 seconds. `NfcHandler.stateReceiver` observes adapter changes. |
| Detect | `NfcController.begin` calls `NfcAdapter.enableReaderMode` for A, B, F and V, skips the system NDEF check and platform sounds, and requests a 250 ms presence-check delay. The `ReaderCallback` enters `discover`. An exclusive `hold` sink takes priority. Otherwise an atomic busy flag, single worker and generation check serialize reads. |
| Wallet | For a configured combined read with ISO-DEP and Pass Type IDs, `protocol/VasReader.read` first selects `OSE.VAS.01`, validates the directory, then requests Apple VAS data for up to eight IDs. `NfcHandler.read` emits `apple-vas`. `HardwareHandler.capabilitySnapshot` reports that backend VAS verification is unavailable. `src/web/scan/input/native-reader.ts` rejects this cryptogram path. Keep the capture contract separate from financial authorization. |
| TrueTag | `NfcController.readTag` invokes `protocol/NdefReader.readType4` directly. It selects `D2760000850101`, selects capability container `E103`, reads file ID and MLe, then reads NLEN and the NDEF body in chunks up to 255 bytes. Main rejects MLe below 15 and checks a 1.5 s budget before exchanges. The decoded URI or text limit is 1,024 UTF-8 bytes. A matching dynamic URL still requires the [SUN verifier](credential-profiles.md). |
| Basic | Type 2 uses `NfcA` with SAK zero and `readType2`. Classic, FeliCa and ISO 15693 can report identifiers without this NDEF path. `NfcController.canonicalUid` normalizes ISO 15693 byte order. `NdefReader.uidReportable` allows lengths 4, 7, 8 and 10. `isRandomUid` flags four bytes starting with `08`. ISO-DEP takes precedence over A/B in `techName`. |
| Deliver | `NfcHandler.tag` emits `nfc-tag` through `ScanHandler.deliver`. `ScanGate` uses 1,500 ms for same-source fingerprint suppression, 2,000 ms for acknowledgement and 15,000 ms for the verdict when the page does not advertise `scanAck`. The two-second duplicate comment in `NfcHandler` differs from executable code. Dynamic reads can differ on each capture. An acknowledgement never proves a business action. |
| Hold | `TagSessionHandler` uses `NfcController.hold` and `TagSessionIo.open(tag, readNdef)`. `protocol/TagSession` and `protocol/ApduAllowList` restrict tag operations. `release` resumes the desired scan formats. Main adds `HoldVerifier`, `protocol/TagHold` and `protocol/KeyGate` to verify a write authorization and constrain a specific factory-keying sequence. |

Two current behaviors need explicit separation from the new path. `NdefReader.fallsThroughToTag` checks `UNSUPPORTED_CARD`. `VasReader.payload` can produce that code for `6A82` at more than one protocol stage. Also, `readTag` can report just the UID after an I/O or parsing failure. `TagSessionIo.open` can do the same. Neither outcome establishes that the secure application was absent. Record the exact failing step inside the driver. Permit another probe only after a qualified initial absence under the [common rules](reader-architecture.md).

## Proposed handoff on Android

Keep [customer consent](customer-consent.md) in the main `/scan` WebView. Staff use the regular or 180° layout on the same device. Kiosk keeps the [upright guest flow](embedded-readers.md). The selected facing applies to the complete interaction, including focus targets, help, timeout and buttons. Preserve OS orientation, camera coordinates, device role and accessibility order. The shared surface never shows the operator's search, prior guest, photo history or a preselected answer.

1. **End capture first.** After a scoped read, release any held tag and USB slot, disarm desired formats and stop `NfcController` before showing the question. Block rearming in `ScanHandler.resumeReader` until the interaction ends. `scanAck`, `ScanGate` expiry and a disconnected reader are transport events. None is a decision. Discard stale callbacks and competing reads instead of queuing them for the next guest.
2. **Control all input.** `MainActivity.dispatchKeyEvent` routes wedge keys and can refocus the WebView. Inhibit scanner bursts, barcode broadcasts, pending Enter or Tab suffixes and operator shortcuts for the entire handoff. A customer must be able to reach and deliberately activate either choice with TalkBack, keyboard or touch. A focus change, Back or a touch begun before the prompt cannot select Accept. A previously declined request goes privately to the desk without a new prompt.
3. **Keep authority separate.** `DeviceModeHandler.coldStart` and `MainActivity`'s router gate enforce the native profile. Keep `src/shared/contracts/native-device-policy.ts:LOCKED_PROFILE_ALLOWED_OPS` restrictive. A paired Kiosk, pinned screen, device-owner lock task, staff PIN or successful card read cannot act as the account owner. Follow the [consent protocol](consent-protocol.md) and use the customer's signed-in device when required. `SecondaryDisplayHandler` carries no private request, grant or answer.
4. **Clear on interruption.** `MainActivity.onPause` sends `cancelled` and pauses the router. Extend this boundary and the web visibility handler to obscure the view immediately, invalidate its interaction generation and discard local state. Do the same on renderer loss, navigation, role or pairing change. Keep answers out of saved instance state, recent-task images and crash diagnostics. On resume, verify the active device and role. Recover an uncertain server outcome by ID through an authorized session. Never restore a previous guest's panel, submit a choice again or auto-arm over a pending action.

The existing `src/web/scan/kiosk/screens/use-kiosk-input.ts` integrates front camera, wedge and Web NFC links only. Adding Android built-in or USB NFC to that flow needs a typed Kiosk evidence route, permission checks and current reader settings. For external readers, require `src/shared/contracts/nfc-reader.ts:readerMayRead` including staff-menu pinning. The USB reader report described in `android/BRIDGE.md` currently says `pinned:false`. Until pinning and evidence delivery qualify, omit that route. Never convert failed NFC into a keyboard code or a Basic claim.

**Manager at this device.** The shared [Call manager and Lobby help flows](on-device-manager.md) own the request. Clear guest state. Re-arm the selected input first for the manager badge, then after personal PIN verification for exactly one fresh customer tap. Check a new capture generation on every reader-mode, broadcast, wedge and USB callback. Clear the grant on pause or user change. Restore the original operator or empty Lobby before a reset can show a fresh question.

## Proposed integration

Register `CredentialHandler.java` in `HandlerRegistry.java`. Share the existing page trust checks and lock policy. Add `physicalCredentialsV1` only when the shell and page support the new result contract. `beginCredential` takes an exclusive, generation-bound lease. `cancelCredential` cancels polling and in-flight I/O, preserving uncertain writes. Publish `credentialResult` only for the active transaction. A restarted page queries its transaction before arming again.

In `NfcController`, route a leased tag before `VasReader.read` or `readTag`. Factor the connection part of `TagSessionIo` from its probe so the held path cannot preselect NDEF. Add `protocol/CredentialRouter.java` for the testable selection logic. Keep `protocol/ReaderCard`'s USB channel behind the same interface. This Java sketch omits Android thread dispatch and dependency constructors.

```java
interface CredentialChannel extends AutoCloseable {
    TransportLimits limits();
    CardResponse exchange(ApprovedCommand step) throws IOException;
    void close() throws IOException;
}

void handleOnWorker(Tag tag, Lease lease) throws IOException {
    owner.requireCurrent(lease);
    ReaderPlan plan = policy.authorizedPlan(lease);
    Evidence proof;
    try (CredentialChannel channel = channels.openWithoutProbe(tag, plan)) {
        Route route = router.select(channel, plan, lease);
        proof = route.present(channel, plan.challenge());
        owner.requireCurrent(lease);
        if (plan.permitsCardMutation()) {
            handleProtectedAction(channel, route, proof, plan, lease);
            return;
        }
    }
    owner.requireCurrent(lease);
    journal.recordSubmission(plan, proof.digest());
    Decision decision = authority.decideReadOnlyPresentation(proof, plan);
    journal.record(plan, decision);
    results.publishIfCurrent(lease, decision);
}
```

The read-only branch refers to the card. The server can still commit an authorized admission. Persist the transaction and request before calling the authority. In `handleProtectedAction`, journal the submission, verify the returned reservation and current lease, persist the prepared effect and execute or recover only that command. An outer error boundary preserves `pending` after a possible effect, even on `close` failure. A page reload never replays a mutating APDU. Use the current status and receipt to resume.

For an event, pre-arm the signed intent and request the `tag` format explicitly. A SUN-only lane omits `wallet-vas` and the VAS SELECT. Use `Tag.getId()` and the complete dynamic message from the same observation. Keep general CC-based discovery for mixed stock. Allow a single E104 file-image read on a dedicated, qualified stock and controller combination only. Close the channel and suppress repeat callbacks through removal before rearming. No WAN request, configuration command or write belongs in this capture. Measure handheld and direct-USB performance independently of the [fixed PC/SC targets](venue-speed.md).

| Driver | Routing and constraints |
| --- | --- |
| ISO-DEP | Prefer `IsoDep.get(tag)` over the underlying `NfcA` or `NfcB`. Preserve the underlying tech separately and refuse a Type B PUPI as a Basic identifier. Connect once. For TrueTag select the declared NDEF file path. In the deferred design the authorized Java SELECT or provisioned DESFire route would run first, using wrapped DESFire consistently through additional frames. Only the selected driver handles response continuation or secure messaging. |
| NDEF | Probe NDEF only on an authorized route. For a Type 4 SUN read, keep one coherent capture including UID and random flag. An incomplete NDEF body, malformed protected record, invalid proof or uncertain technology ends the attempt. A confirmed UID-only route requires a permitted Basic class and active binding. |
| Wallet | Preserve the existing VAS-only flow. Use combined Wallet discovery only with an approved verifier and a card population qualified against that first SELECT. Otherwise present a compatible reader or separate tap. Never issue payment commands in the pass reader. |
| Enrollment | Verify the signed job, application and possession of the expected card, then stage the authorized update, read back version and proof, and confirm the server record. On loss, re-establish identity and inspect that same job. Applet installation and issuer secrets remain at a controlled station or service. |

Android's [reader mode](https://developer.android.com/reference/android/nfc/NfcAdapter) is foreground-only. Keep `FLAG_READER_SKIP_NDEF_CHECK` to prevent an OS NDEF probe from preceding selection. A and B suffice for the ISO-DEP profiles. Include F and V for supported tag families when permitted. Do not depend on deprecated `ACTION_TAG_DISCOVERED` dispatch or background launches. Use the existing foreground lifecycle on resume. On pause, untrusted navigation, settings, screen lock, adapter disable or logout, invalidate the lease, close live technologies and stop or release the held reader. Reject stale callback generations even if Android subsequently delivers a result.

[IsoDep](https://developer.android.com/reference/android/nfc/tech/IsoDep) handles RF block fragmentation. APDU sizes and application fragmentation remain the driver's responsibility. Intersect `getMaxTransceiveLength()`, negotiated application limits, secure messaging overhead and tested hardware limits. Use short APDUs by default. A short case-4 command can occupy 261 bytes, including 255 data bytes. Existing `src/shared/contracts/{reader-bridge,tag-program-bridge}.ts` cap each hex string at 520 characters, only 260 bytes. Keep new traffic native. Require `isExtendedLengthApduSupported()` and independent card and driver support before extended use. Bound response size and frame count separately. Never shorten an authenticated command after sealing it.

Only one [tag technology](https://developer.android.com/reference/android/nfc/tech/TagTechnology) can be connected at once. Do blocking operations off the UI thread. Existing ISO-DEP and Type 2 timeouts are 2,500 and 1,000 ms. Set each timeout to the lesser of the qualified command limit and remaining monotonic task budget. Track all active transports so cancellation can close them from another thread. Distinguish removal, timeout, unsupported technology, invalid status and card refusal. Never log platform exception text carrying a tag identifier.

### Existing programming caveats

`TagWriteHandler.AndroidNdefPort` asks for `Ndef.get(tag)` or `NdefFormatable.get(tag)`. The [skip-check flag](https://developer.android.com/reference/android/nfc/NfcAdapter#FLAG_READER_SKIP_NDEF_CHECK) explicitly prevents enumeration of `Ndef`. Closing the raw connection cannot add that technology. Generic NDEF writes therefore require a separately qualified route. For an eligible Basic write, use the current constrained Type 2 path where supported, or end polling and discover afresh with NDEF checking enabled. Rebind the authorized job to the new observation before writing. Never apply this recovery to a protected credential.

On main, `HoldVerifier` fetches `GET /api/v1/scan/tags/writes/{id}/hold` at the pinned origin with the device cookie and `x-tag-uid`. `TagHold.verify` limits the window to five minutes. Preserve the native verification, expiry, purpose restrictions and fresh verification tap. The `tagWrite` feature does not satisfy the `tag-write` format check in `src/web/scan/platform/key-runtime.ts` and `src/web/scan/tag-job/caps.ts`. `HardwareHandler` advertises `wallet-vas`, `tag-uid` and `tag-sun` formats on a supported v2 device. Require a release-build end-to-end check before offering built-in keying. Do not expand this page relay into a general management interface.

## USB, Bluetooth and secure modules

- **USB today.** `ReadersHandler` advertises `nfcReaders` on supported USB hosts. `UsbReaders` handles Android permission, detach, a monitor and serialized I/O. `protocol/ReaderModel` recognizes ACS vendor `072F` and product-name matches for ACR1555, ACR1552, ACR1252 and ACR122. `protocol/CcidSlot` reassembles transfers and checks sequence and slot. `ReaderCard` expires idle sessions after 10 s. A 2 s reconnect filter uses ATR, which can match unrelated cards. Keep it out of transaction identity. The current implementation addresses contactless slot zero only.
- **USB proposal.** Keep [USB Host](https://developer.android.com/develop/connectivity/usb/host) permission per attachment. Validate the actual interface, endpoints, firmware and power budget before claiming. Add a separate SAM endpoint and allow only vetted module operations under a terminal policy. The [ACR1555U](desktop.md) uses distinct USB interfaces. Qualify concurrent use and unplug during a write. If a required module is unavailable, disable that operation. `ReaderModel.passThrough`'s firmware floor of 1.3.1 concerns an ACS raw command. It does not determine ISO-DEP capability.
- **Bluetooth proposal.** `ReadersHandler` returns `READER_UNSUPPORTED` to `readerDiscover` and `readerPair`. The manifest's `BLUETOOTH_CONNECT` alone does not implement discovery. Gate any ACS adapter on documented host authentication and [production distribution rights](desktop.md). Keep BLE disabled when either requires unavailable private terms. Use [runtime scan and connect permissions](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions) on Android 12+, or the appropriate legacy permissions and location policy on older versions. Confirm device identity, authenticate every connection and handle revocation, disconnect and stale callbacks. A keyboard reader stays text-only. Disable personalization over BLE pending separate approval.

[Android HCE](https://developer.android.com/develop/connectivity/nfc/hce) would be a separate holder product using AID routing and `HostApduService`. Reader mode disables card emulation on that controller. A phone credential needs independent keys, revocation and allocations. HCE support establishes no native DESFire compatibility.

## Acceptance

Verify a card left in the field throughout a handoff, USB removal, a scanner suffix while Accept has focus, both facing choices, TalkBack traversal, a paused Kiosk and process recreation after a submitted answer. Require zero unintended responses, no private data on a secondary screen and a clean next visit. Confirm an unpinned reader cannot enter the Kiosk flow.

Extend `android/app/src/test/java/im/plrs/passbook/reader/ScanGateTest.java` and `protocol/{NdefReaderTest,VasReaderTest,ReaderModelTest,CcidTest,ReaderCardTest,ReaderArmsTest,TagSessionTest}.java`. Main also has `HoldVerifierTest.java` and `protocol/{ReaderCardHoldTest,TagSessionHoldTest,ZeroKeyLiftVectorsTest}.java`. Exercise initial SELECT absence versus a later `6A82`, NDEF failure after UID capture, cancellation during a blocked call, stale generations, interleaved barcode and card, bounded continuation, failed hold, wrong job and recovery of a committed write.

Use signed builds across the minimum and current OS families and multiple NFC controllers. Record technology lists with and without skip-check, first card command, maximum successful command and response, polling interference, talk time, held-card duplicates, USB permission loss, powered hub behavior, SAM concurrency and BLE reconnect. Require one result per transaction, zero unapproved writes and no UID fallback after a secure failure. These are release criteria, with physical coverage outstanding.
