# One scan and a separate customer decision

**Decision.** Keep the paired `/scan` experience. Its task, venue and authority determine the accepted inputs. Prefer the built-in reader. Alternate readers share the same transaction and the same decision rules. A scan can identify a pass or a candidate assignment. Only a current, scoped permission from the right customer can authorize sharing their [Person](person-profile.md) data.

The active design covers existing pass inputs, Basic and TrueTag. [Java Card, DESFire EV3 and dual cards are on hold](hardware-hold.md). Their routes, examples, capability values and tests below preserve the comparative design for a separate benefit review. Exclude them from current discovery, reader builds, procurement and release criteria. A future dual route would select one application per action. No operator selects a protocol.

## Keep the scanner surface

![Current handheld ready state in the visual gallery with the venue capsule, camera, seated Buddy and input controls.](guide/ready.png) ![Current handheld admission result with the compact verdict and existing inputs.](guide/result.png)

*Current visual gallery in dark mode, synthetic data. The camera placeholders contain no live footage.*

Keep `src/web/scan/ui/scan-shell.tsx`, `ui/input-bar.tsx:InputBar`, `result/result-sheet.tsx:ResultSheet` and their current focus and feedback behavior. The operator's choice stays at the level of the transaction. Use the paired reader status control for diagnostics and supported hardware. Show selection only for a real benefit choice. A status that requires a retap must say whether to keep holding, remove and present again, or contact staff. [Party review](party-admission.md) and [private history](operator-history.md) use expanded views away from the fast path.

## Proposed handoff within the existing scanner

Keep pass presentation, [customer consent](customer-consent.md) and the resulting business action distinct. Select the intended beneficiary first. A user-bound tag with several passes, a family booking or a party count does not say who may share whose details. Neither an authenticated SUN read, a staff badge, a guest agreement nor the ability to operate this scanner confers account authority.

| Surface in fetched main, under `src/web/scan/` | Integration |
| --- | --- |
| Staff handheld, Console and split view · `boot/ready-screen.tsx:ReadyScreen` → `paired.tsx:Paired` → `scan-loop.tsx:ScanLoop` | Mount a customer step above the **entire** work area, including operator search, history and hotkeys. Before handover choose regular or 180° facing across the counter. Rotate the whole interaction together, including warnings and controls. Keep the same reading order, focus and touch geometry. Cover the staff UI until control returns privately. |
| Kiosk · `boot/kiosk-boot.tsx:KioskBoot` → `kiosk/use-kiosk.ts:useKiosk` → `kiosk/screens/kiosk-stage.tsx:KioskStage` | Use an upright guest step in [Lobby](embedded-readers.md), anchored to the current visit and deadline. A reload clears the guest state. |
| Customer screen, Monitor and accessory display · `live/live-screen.tsx`, `customer-display.tsx` | During the handoff keep the projected status neutral. No request details, refusal reason, approval control or link that confers authority. A touch-capable display retains its assigned role. |

Treat facing as a Staff device preference in the proposed scanner and operator settings, with a per-handoff choice before transfer. `src/shared/contracts/scan-settings-base.ts:ScreenOrientationSchema` describes landscape or portrait. Keep that dimension and `native-device-policy.ts:DeviceModeProfile.orientation` unchanged. Do not let an orientation event, delayed keyboard suffix or tap carried over from the staff screen choose an answer.

### Required sequence

1. **Check before any effect.** For a task that depends on profile sharing, add an online preflight under the [consent protocol](consent-protocol.md). Reuse internal resolution and authority checks without publishing an outcome. In `src/worker/modules/scan/routes.ts`, even `POST /resolve` calls `publishScan`. In `kiosk/scan.ts`, `kioskScan` runs `act` before projection. An overlay on either result arrives too late. Enforce the same prerequisite at the writer for every applicable input, including old clients. Ordinary admissions with no new disclosure keep their existing path.
2. **Use the narrowest valid answer.** An effective permission covering the selected issued pass, beneficiary, recipient, purpose, output, duration and channel can satisfy the request. A previous refusal routes privately to the [desk](desktop.md) without a repeat prompt. A [manager can come to the device](on-device-manager.md), authenticate and handle the same case after a fresh customer tap. If the customer must decide, release the RF session, stop accepting all scanner sources and show the verified recipient, purpose, exact [field labels](profile-catalog.md), duration and **Accept** / **Decline**. Display no profile values on the shared device. Age range, exact age and date of birth are separate outputs. City only excludes the rest of the address.
3. **Bind the answer.** Require the protocol's holder authority for that exact request revision. Where the shared session cannot establish it, open the matching request under the customer's authenticated [My passes → Day pass → Sharing](pass-sharing.md). A button press alone cannot authorize release. Keep the request private while waiting. A declined, expired, offline or unknown request never yields a new grant. No retry through a different credential or a less precise output without authority.
4. **Resume deliberately.** Recheck the current beneficiary, presentation authority, actor, site, policy and decision before release or a dependent action. Recover an uncertain answer by the original request ID. Only the still-active visit can continue. Require fresh evidence if the scan proof expired. A release grants no ticket redemption, payment, guest admission or access override. If disclosure is optional, continue only the independent service the customer chose.
5. **Clear the surface.** Back, expiry, loss of visibility, device or role change and abandonment invalidate the local interaction. Discard delayed callbacks, queued captures, text and thumbnails. Never convert an interruption into a refusal. Clear customer state before restoring the operator or welcoming the next visitor. A visitor must never enter the private operator view merely by pressing Done.

Keep the existing server-side pass projection controls. In `src/worker/modules/scan/`, `projection-privacy.ts:projectScanInputs` and `scanIdentity`, `dto-projection.ts:cardPrivacy` and `member-photo.ts:photoPolicyForResolved` constrain pass-derived fields, titles and portraits. Apply a separate Person grant check to each new output and recipient. An allowed profile field cannot unhide a blocked pass field. A visible pass title cannot authorize retrieval of its owner's name, address or earlier photos.

## Default deployment with publicly available components

Use the existing [iPhone](ios.md) or [Android](android.md) scanner for mobile work and [USB PC/SC](desktop.md) at fixed desks. Android also has a direct USB CCID adapter. Specify Basic for explicitly accepted identifier risk and **TrueTag with hosted SUN verification** for authenticated dynamic reads. Their normal read paths need no proprietary reader SDK, negotiated hardware program, card-management license, MFi accessory integration or SAM. The proposed desktop host and improved routing still require engineering and qualification. Standard platform terms, app signing, scanner authorization and the issuer's own keys still apply.

| Service and status | Required evidence and authority | When unavailable |
| --- | --- | --- |
| Basic lookup or supervised low-risk use | Supported stable identifier, scoped binding and site policy. No authentication claim. | Refuse an uncertain or protected read. Offer a separately initiated staffed lookup. |
| TrueTag admission | Capture the complete Type 4 message and observed identifier. PassBook verifies the [provisioned keyset and counter](credential-profiles.md) and commits the approved action. [NXP's public NTAG 424 DNA specification](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) and [AN12196](https://www.nxp.com/docs/en/application-note/AN12196.pdf) document this interface. | Without a reachable verifier, stop secure admission unless a separately commissioned venue can verify and authorize under [offline policy](offline-architecture.md). A cached URL is insufficient. |
| Java, DESFire or dual application · on hold | Java would need installed code, issuer rights and proof keys. Native DESFire would need authorized application keys and a supported protocol implementation. [NXP identifies full EV3 documentation as NDA-controlled](https://community.nxp.com/t5/NFC/Mifare-DesFire-EV3/m-p/2113628). | Public retail stock or a successful SELECT grants no application rights. Leave these routes disabled. Keep contact administration, optional SAMs and partner controller keys outside the ordinary scanner. |

The default shopping list and binary distribution exclude optional libraries requiring private licenses. Inspectors, unattended locks, regulated payments and signing have separate acceptance requirements. Do not substitute Basic or a dynamic URL for the stronger proofs required there.

**Shared TrueTag.** Today's `nfc/systems/sun.ts:verifySunTap` enforces the requesting organization's keyset. Preserve that path for organization-issued tags. The proposed [shared card](overview.md) uses a separately provisioned PassBook keyset. Only a trusted native host or local service sends the observed UID and exact dynamic message to its designated verifier. The verifier checks card freshness and the approved relationship, then returns a short-lived result bound to issuer, mode, audience, reader and transaction. Give the organization its own scoped reference. Never distribute a common key or global tag lookup to organizations, expose the raw evidence to a page or try another tenant after refusal. The fixed UID can still correlate physical observations. A lane without a trusted evidence path cannot accept shared cards.

## Fixed event admission

For a homogeneous event, configure the lane for one enrolled TrueTag layout before the first visitor. Bind a short-lived, single-use admission intent to the paired reader, actor, event, direction, current policy and permitted writer **before** presentation. Refresh unused intents out of band. Invalidate them on reconfiguration, expiry or authority change. The intent identifies the action, never the next person. A disconnected issuer must have explicit delegated authority.

Run the [fixed USB sequence](desktop.md) in one native call. Capture once and release the card before submitting evidence. Skip VAS, alternative AIDs, generic NDEF discovery, writes and WAN calls during the hold. A release cue means the visitor can remove the card. Signal admission only after authenticated freshness, entitlement selection and durable commitment. A wrong layout or ambiguous read ends the attempt. Move exceptions to a staffed mixed lane with a new authorized presentation after resolving any pending effect.

The default quantity is one. A member or authorized operator can preselect an explicit party count where [group admission policy](party-admission.md) permits. For automatic group entry, bind that count and the holder's confirmation of the exact benefits to the intent before the tap. A staff selection alone is insufficient. One verified presentation can cover that group when the writer can commit every requested right and capacity place under the agreed terms. Preserve one admission and passage authorization per entrant. Ordinary taps, RF bounces and additional eligible tickets never authorize a guest. Resolve new sharing requests before arrival or privately off the automatic lane. A missing required decision leaves the uncommitted group intact.

The [venue speed targets](venue-speed.md) for qualified wired lanes are **p95 100 ms** through capture and release, **200 ms** through authorized hosted or venue SUN verification and **250 ms** through the durable decision. These are cumulative, unmeasured design budgets from detection. Measure removal, passage, rearming, exception traffic and actual people per minute separately. Mixed lanes and handhelds retain general discovery and separate budgets.

## Existing path and integration points

Paths below are relative to `src/`. The supplied checkout is `06cb6d6fc1`. The fetched main comparison is `0cea716cf5`. Both have the following path except where noted.

| Boundary | Inspected source | Proposed change |
| --- | --- | --- |
| Native scanner | `web/scan/input/native-reader.ts` (`connectNativeReader`), `platform/native-runtime.ts` (`createNativeRuntime` relative to the scan app), `input/native-reader-schemas.ts` (`Scan`) | Negotiate a feature on wire v2. Add a distinct result parser. Legacy `nfc-tag` narrows to UID, random flag, technology and NDEF, losing richer chip or error information. Never squeeze an authenticated presentation into that shape. |
| External reader | `web/scan/input/native-readers.ts` (`createNativeReaders`) exposes `ReaderSlot` to `input/reader/reader-source.ts` (`createReaderSource`). `read-tag.ts` reads ATR and `FF CA`, then Type 2 or Type 4 as applicable and always closes the card. | Dispatch at card arrival **before** `readTag`. Keep the existing adapter for legacy reads only. Move secure protocol execution inside the native reader or service. |
| Browser | `web/scan/input/web-nfc-source.ts` (`createWebNfcSource`) reads a serial and first usable URL or text. `input/reader/keyboard-tag.ts` has the wedge rule. | Keep [Web NFC](https://developer.chrome.com/docs/capabilities/nfc) for NDEF on supporting browsers. A wedge conveys text only. Neither can host the smart-card protocols. |
| Ownership | `web/scan/platform/reader-runtime.ts` (`createReaderRuntime`) supplies role defaults and `settings: null` to the keyboard rule. `shared/contracts/nfc-reader.ts` (`readerMayRead`) requires an enabled, staff-menu-pinned reader at a kiosk. | Wire through actual settings and epoch. In main, `worker/modules/scan/device-reader.ts` exposes `nfcReaderSettingsOf` and `nfcReaderStatusOf`, migration `0535_scan_nfc_reader.sql` adds `scanning_devices.nfc_reader` and `reader_epoch`. Status is telemetry. Enforce permission independently. |
| Input and display | `web/scan/input/claim.ts` (`createInputClaims`), `input/bus.ts` (`createBus`), `input/normalize.ts` (`normalizeRead`, `tagSignature`), `input/types.ts`, `machine/types.ts`, `machine/commands-wire.ts` on main | Preserve badge ownership, barcode, camera, QR, bundle and manual paths. Add a mutually exclusive credential result. Route the final outcome through the same reducer. A completed action must never become another `read` that triggers `act` again. |
| API | `shared/contracts/scan.ts` on the supplied checkout, `shared/contracts/scan-act.ts` on main (`ScanInputSchema`). `worker/modules/scan/guard.ts`, `authority-checks.ts`, `resolve.ts`, `act.ts`, `act-claim.ts`. | Use [the proposed contracts](api-contracts.md) to resolve proof to a scoped binding. Reuse the current resolver, action and authority machinery for pass actions. Keep payment and purse posting with their own authority. |
| Programming | `shared/contracts/{reader-bridge,tag-program-bridge,nfc-tag-writes}.ts`, `web/scan/input/tag-write/`. Main adds `web/scan/platform/native-key-bridge*.ts` and `web/scan/tag-job/caps.ts`. | Preserve allow-lists and verification of the server-issued hold. Enrollment has an exclusive job and reader lease. A normal scan cannot arm a write job. |

The scanner is the paired principal. The reader is the RF or contact endpoint acting for that principal. A `ReaderState` id such as `r-1234abcd` is a local display handle. Use a separate registered reader key and certificate for the reader service, bound to its scanner, site and allowed ports. A USB serial, Bluetooth address, attachment or ATR proves no authority.

The current external source watches every permitted slot in parallel. Its reconnect rule suppresses a repeated UID for 2,000 ms. Keep parallel arrival detection, then award **one** lease before issuing any application commands. If multiple slots can win, bind the signed intent to the winning `readerId` before proof. A pre-issued intent for reader A is invalid on B. If a specific reader is named in advance, leave other slots unarmed for that action.

Keep `shared/contracts/scan-device.ts`'s five legacy NFC format names and limit. Unknown enum entries can cause `web/scan/platform/native-capabilities.ts:setNativeCapabilities` to discard the snapshot. Advertise the new feature separately and request a versioned capability record only after negotiation. In main, `shared/contracts/reader-bridge.ts:transportAllows` permits Basic writes through built-in, USB or native Bluetooth. Both program and factory keying allow only built-in or USB. Neither rule proves that a particular shell implements the transport.

## Proposed interface and authority

Add `src/shared/contracts/credential-bridge.ts` alongside the current reader contracts. Coordinate the schema, feature budget, native operation inventories, locked-device policy and shared fixtures with the scanner contracts owner. Both parties must opt into `physicalCredentialsV1` in `hello` and `ready`. Main's `web/scan/platform/page-bridge.ts` (`connectPageBridge`) owns handover. A change of owner cancels a pending capture and leaves an uncertain commit recoverable by its original ID. The feature limit in `shared/contracts/native-shell.ts` rose from 16 to 32 between these revisions. A missing feature means unavailable.

```ts
// Proposed semantic interface. The native host owns the physical connection.
interface CredentialReader {
  capabilities(): Promise<ReaderCapabilities>
  beginCredential(request: {
    transactionId: string
    signedIntent: string
  }): Promise<CredentialResult>
  cancelCredential(transactionId: string): Promise<void>
}

interface ReaderCapabilities {
  readerId: string
  transport: 'builtin' | 'usb' | 'bluetooth' | 'pcsc' | 'embedded'
  profiles: ('basic' | 'sun')[]
  maxCommandBytes: number
  maxResponseBytes: number
  canDetectRemoval: boolean
  canResetField: boolean
  trustedTime: boolean
  secureModule: boolean
  journalReady: boolean
  firmwareProfile: string
}

interface CredentialResult {
  transactionId: string
  state: 'approved' | 'refused' | 'choice' | 'pending' | 'cancelled'
  reason?: string
  receiptId?: string
}
```

The bridge uses ops `beginCredential`, `cancelCredential` and event `credentialResult`. The event is a display projection. The host verifies the authority's result and retains its evidence. The page can retrieve authorized choice details by transaction ID. It cannot supply a recipient URL, APDU, AID, key, PIN, amount override or arbitrary digest. A status read never initiates a new action. A `choice` or `pending` response settles that bridge call only. Resume through a signed continuation or a status refresh. The page must ignore stale projections after a terminal outcome.

1. The cloud or delegated venue issues a signed `CredentialIntent`. For a disconnected device the signed policy must explicitly delegate minting to that enrolled device. Require `transactionId`, `orgId`, `mode`, `audienceId`, `readerId`, `purpose`, `actionId`, `policyVersion`, `challenge`, `intentSalt` and `expiresAt`. Keep the salt private. Apply the [complete intent schema](api-contracts.md) for each origin. Bind the scanner/session, applicable event, zone, direction, resource, quantity, merchant, amount and currency. Reject changed fields, reuse with a different request, stale grants and Test/Live mismatch.
2. Intersect signed policy with measured capabilities and the local allow-list. Specify allowed profiles, exact application order, minimum evidence per operation, permitted legacy classes, terminal identity, consent, freshness, write permission, route per qualified card OS and allowed decision authority. Obtain an up-to-date signed time anchor where required. A software capability report can remove an option. It cannot elevate one.
3. Acquire a single lease for the transaction across the built-in reader and allowed external slots. Competing card or barcode callbacks cannot create another transaction. Use a separate transaction per staffed lane. With multiple candidates already present at arbitration, clear the field and re-arm. Isolate the scanner from programming, badge sign-in and the [signing client](signing.md).
4. A native driver produces `CredentialEvidence` for one enabled profile, `basic` or `sun`. Reserve `java` and `desfire` for a future negotiated version. Bind transport observations to the transaction using the registered device. Only a profile that can answer a challenge proves the card saw it. In particular a wrapped SUN URL does not authenticate the purchase amount.
5. The designated authority authenticates the evidence, applies [entitlement selection](credential-selection.md) and checks rights at commit. On main this extends `scanActorChecks`, `scanCapabilityChecks`, `requestHashOf` and `claimOf` for scan actions. Where an action needs a second decision, issue a bounded continuation for the same transaction and step. Bind it to the selected beneficiary, credential generation, explicit choice and every amount. Use a fresh challenge for changed scope, expired proof or a new card session. Never reuse an admission proof to authorize spending.

## Discovery and route selection

The rules below are ordered. Before sending the first command, include any command the OS or reader has already issued in the route state. An ATR, UID, NFC technology or `GetVersion` response may constrain the transport. None selects a person. The application list is issuer-configured and finite. Do not enumerate organizations or on-card applications.

| Situation | Dispatch | Stop rule |
| --- | --- | --- |
| Payment, identity or enrollment purpose | Only a separately initiated, scoped purchase, disclosure or enrollment flow. An express purchase agreement applies only to its payment terms. A Person request uses its own grant. | No policy, no session. Never probe EMV, PIV, FIDO or issuer management while checking membership. |
| Known entry, transit or access policy | Try the prescribed application first. A TrueTag lane targets its NDEF layout. Deferred examples include Java presentation at `F050424B0101` and a DESFire door using its provisioned DF or approved native route. | A selected application owns the attempt. Absent entitlement, unsupported version, revoked key, authentication error or incomplete exchange ends it. |
| Mixed ISO-DEP lane · on hold | Use only a lab-qualified sequence. Example for an admission deployment is Java presentation → DESFire ISO DF → NDEF. A DESFire-first deployment may require a different first command. Honor a matching OS preselection. | Advance only after a definitive, side-effect-free **pre-authentication absence**, such as `6A82` for the exact initial ISO SELECT on a tested route. Any other status needs an explicit profile rule. No continuation after a proof starts. |
| DESFire · on hold | ISO name `F050424B0201` or documented engine selection then native application `0x504201` (wire `01 42 50`). Use the provisioned file, key and communication mode. | The ISO name need not select a combined card's DESFire engine. A wrong initial route may require an RF reset. Preserve intent, ask for removal and retap, then use the qualified initial route. |
| Type 4 NDEF or other eligible NDEF | Read the record once. Route a PassBook dynamic URL to SUN verification. Keep static record verification distinct. Do not open URLs. | A malformed protected record, missing fragment, broken read or failed MAC is terminal. Never convert the rejected bytes to a barcode or a Basic request. |
| Positive Basic classification | Accept a stable canonical UID only under a policy explicitly allowing identifier-only credentials and an active Basic binding. A legacy UID-only ISO-DEP card needs an approved legacy profile and completed discovery, or a dedicated supervised lane. | No random ID, ambiguous card, protected binding, unknown secure state, partial read or silent enrollment. An unrecognized UID goes only to a separately authorized assignment flow. |

These AIDs are lab examples. Production requires an allocated namespace and a tested selection matrix. The Java purse AID `F050424B0102` is outside ordinary discovery. No speculative read runs after the first positive match. If two eligible mechanisms are known for one carrier, a signed route fixes which one is authoritative for the action. A choice between *passes* happens after authentication. It never changes the application just used.

For combined cards, require a deterministic first-SELECT contract or constrain enrollment to a single reachable route per purpose. The [French CPS V4 design, §3.6](https://esante.gouv.fr/sites/default/files/media/document/ANS_CPSV4_0010_desfire_v02_cp.pdf) uses the DESFire engine AID `D2760000850100`, distinct from the NDEF name ending in `01`. This applies to CPS V4 only. The [Cryptnox CLI compatibility notes](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html) document a different product's first-command and reset dependencies. A failure after Java selection can mean the channel is still routed to Java. Never interpret it as proof that the DESFire environment is absent. See [dual cards](dual-card.md).

### Legacy compatibility boundary

Continue `worker/modules/nfc/systems/registry.ts` (`recogniseTag` tries SUN before UID), `systems/sun.ts` (`verifySunTap`, `sunStale`) and `scan/evaluate-tag.ts` (`tagReadOf`, `planTagReads`, stored-system match). These protect known tag bindings. They cannot reconstruct an ignored record or prove a client finished discovery. `shared/contracts/nfc-tag-read.ts:TagReadSchema` already defines `incomplete`. External `readTag` sets it on card loss after reading the ID and `tagReadOf` rejects it. Preserve it through the native adapters too. Carry a separate refusal for an ambiguous route. Block weak evidence at the server by binding and action policy. Never register the UID of a higher-assurance card as a Basic backup. A low-trust lane must tolerate copied identifiers. Blocking software fallback cannot make UID comparisons authentic.

Keep the current Apple Wallet pass, QR and barcode paths. On both snapshots Android can capture a VAS cryptogram, yet `connectNativeReader` sends an error and calls `unsupported()` for `apple-vas`. iOS reports VAS unavailable. Future VAS and Google Smart Tap use dedicated terminal integrations, keys, merchant or collector configuration and verifier services. [WalletMate II](https://www.acs.com.hk/en/products/641/walletmate-ii-mobile-wallet-nfc-reader-apple-vas-google-smart-tap-certified/) advertises certification. [Apple's program](https://developer.apple.com/wallet/loyalty-passes/) and [Google's terminal requirements](https://developers.google.com/wallet/smart-tap/introduction/overview) still apply to the deployment. Certification alone supplies no PassBook verifier. Where phone-wallet polling conflicts with smart-card discovery, use a certified multiprotocol reader with proven ordering, a separate lane or a guided second presentation.

**Never normalize evidence into a different credential.** In the supplied checkout, `web/scan/input/normalize.ts:normalizeRead` strips control characters from NDEF text. Main's `NDEF_REFUSED` drops the record on those characters and can leave a UID. Neither behavior proves that a protected record was absent. In the proposed driver, validate record type, bytes, framing, encoding and length before display or text cleanup. If an unexpected record precedes a protected one, do not use the first printable text as a substitute. Ignore ordinary unrelated records only under a documented multi-record format. Otherwise stop. Carry the distinction between absence, incomplete capture and invalid proof through every bridge.

## One-hold qualification

Each cell describes a proposed route after qualification. The last three rows are on hold. “Online” includes the round trip to the service. A card-holding step may finish before the screen shows a backend decision. Never ask someone to hold their card in the field while reviewing personal information.

| Credential | Built-in iPhone | Built-in Android | External PC/SC or embedded |
| --- | --- | --- | --- |
| Basic | One foreground hold for a reportable stable ID. | One hold with the allowed technology. | One hold or insertion with a supported UID command. |
| TrueTag | One Type 4 read, then online verification. | One direct Type 4 read, then online verification. | One NDEF capture, then authorized verifier. Fresh verification after keying is a separate tap. |
| Java | One hold if the declared AID routes correctly and the proof fits the deadline. | One hold with ISO-DEP and a qualified exchange size. | One hold or insertion with a verified SELECT route. |
| DESFire | Conditional on exposed tag type, wrapped commands and reachable key service. | Conditional on wrapped commands and reachable key service. | Prefer a wired local SAM for isolated verification or mutation. |
| Dual | Require a compatible discovery list. Change the list before a guided retap if supported. | Require control of first command and an explicit route. Retap for field reset if necessary. | Require control of host probes and field reset. One environment per action. |

Advertise a single tap only for a qualified deployment with unambiguous routing. A retap after uncertainty requests the same transaction. On a remote choice, the existing proof can support a server-only operation within its authorized scope and validity. Require fresh proof for a changed intent or a new card session. A second paid unit, signature or personal disclosure always requires explicit scope.

## State and recovery

#### Capture

```mermaid
stateDiagram-v2
    [*] --> Armed: current intent
    Armed --> Captured: one target
    Captured --> Selected: allowed route
    Captured --> Retap: new field required
    Retap --> Armed: fresh attempt
    Selected --> Verified: proof accepted
    Selected --> Refused: invalid or ambiguous
    Armed --> Cancelled: stop
```

A verified read can require a choice. Bind the signed continuation to this attempt and the precise benefit. Retap if proof has expired. Never return through technology discovery to evade a refusal.

#### Customer review

```mermaid
stateDiagram-v2
    Verified --> Sharing: new request
    Sharing --> Ready: current grant
    Sharing --> Desk: required check declined
    Sharing --> AwaitAnswer: reply lost
    AwaitAnswer --> Ready: confirmed
    AwaitAnswer --> Desk: declined
    Verified --> Desk: prior refusal
    Desk --> End: leave
    Desk --> Staff: manager attends
    Staff --> NewVisit: authenticate and re-present
```

A verified admission that needs no disclosure goes straight to Ready. Cancellation ends that interaction and suppresses late replies. [Manager assistance](on-device-manager.md) runs in its own staff context. After recording the choice, close staff authority and return to normal eligibility and decision checks.

#### Commit and recovery

```mermaid
stateDiagram-v2
    Ready --> Committing: proof current and intent durable
    Committing --> Pending: outcome unknown
    Committing --> Approved: receipt verified
    Committing --> Refused: final refusal
    Pending --> Approved: recover receipt
    Pending --> Refused: proven non-commit
```

Before sending any command that might change state, store the transaction, step, expected counter or version, allocation and request digest in a durable journal. Persist the returned receipt before showing success. Card-local offline commits may be approved locally with upload outstanding under [offline policy](offline-architecture.md). An uncertain commit is always pending. Query the owning authority, recover the same authenticated receipt or inspect the card's bounded transaction history on retap. A later counter with no matching receipt requires reconciliation. Never send another debit on the assumption that the first failed.

| Trigger | Reader response | Result and next action |
| --- | --- | --- |
| Multiple tags reported, competing readers or unstable target | “Present one card.” | No write. Clear and repoll. Many readers expose only the anticollision winner. Use field geometry, lane spacing and one-card prompts where multiple-card detection is unavailable. |
| Missing app, unsupported version or insufficient capability | “Use a supported reader.” | Refuse unless a qualified same-assurance retap is available. |
| Authentication, replay, scope or stale-policy failure | “Cannot verify this card. See staff.” | Refuse with a stable internal reason. Never disclose another organization's name. |
| RF loss before any effect | “Hold the same card again.” | Discard session keys and partial evidence. Reauthenticate against the same intent and intended binding. |
| More than one eligible pass or purchase confirmation needed | “Choose a ticket.” or “Confirm $12.50.” | Pause with `choice`. No paid unit consumed. Cancel or expire if the holder does not confirm. |
| Reader crash, cancellation or RF loss after a possible effect | “Checking the last transaction.” | `pending`. Recover by ID after restart, display the single final receipt and require removal before a new action. |

Suggested interaction limits, subject to measurement, are 15 seconds to present at a staffed station, 2.5 seconds per ordinary mobile exchange, one guided reselection and a separate 30-second choice window within signed expiry. Fixed validators use the stricter lane deadline. Use monotonic elapsed time and interruptible I/O. A timeout never resolves financial state. Existing `scanAck` confirms delivery to the page only. Deduplicate by durable transaction and action step, require removal or deliberate rearm for a second ticket, and keep legacy UID/time and reconnect filters for UI noise only.

## Cross-platform qualification

Extend `src/web/scan/input/{native-reader-tags,native-readers,normalize,claim,bus,web-nfc-source}.test.ts` and `reader/{read-tag,reader-source,keyboard-tag}.test.ts` with the same synthetic cases used by each shell. Main adds `native-reader-ownership.test.ts` and `native-reader-keying.test.ts`. Keep byte fixtures under the shared contract owner and exercise them through `tools/check-reader-vectors.ts`. Require traces only for enabled profiles. The two Java cases are reserved for a possible later study.

| Synthetic input and policy | Expected route | Forbidden outcome |
| --- | --- | --- |
| Customer handoff, wedge Enter, second tag, operator shortcut or screen lock | Only an intentional customer action can answer the current request. Clear the interaction on lock. | Accidental Accept, leaked staff details or replay on the next visitor. |
| Previously declined scope, same person presenting another pass | Preserve the decision and refer privately. | Another public prompt, admission override or permission inferred from a new pass. |
| Enrolled event stock, fixed wired lane, slow verifier | Release after one complete capture. Keep the lane pending until a committed decision. | Approval on read, a speculative second capture or a different guest inheriting the outcome. |
| Unexpected NLEN, missing required UID or expired admission permit | Stop before admission. Recover or direct the visitor to staff. | An extra read to guess a format, an unverified entry or a Basic fallback. |
| Java SELECT `6A82`, known side-effect-free route, allowed DESFire service | Select the configured DESFire route, authenticate its keys and resolve that right. | Enumerating additional tenants after the match. |
| Java SELECT succeeds, later operation returns `6A82` | End the Java attempt and report the failed stage. | A second application or UID lookup. |
| Stable UID, protected NDEF with bad encoding, missing fragment or invalid MAC | Refuse or request a complete fresh read before any effect. | Basic, barcode or assignment flow. |
| Two slot arrivals, or camera capture while an effect is pending | One lease and at most one effect. Require a fresh presentation for the next action. | Double claim or a result attached to the next guest. |
| Policy changes while a choice is open | Recheck binding, policy and current authority before committing. | Charging a different amount, credential or ticket silently. |
| Old page, new shell or feature list over budget | Remain on explicitly allowed legacy operations. Surface an unsupported secure task. | Downgraded presentation for the secure task. |

Platform details follow in [iOS](ios.md), [Android](android.md), [desktop](desktop.md) and [dedicated readers](embedded-readers.md).
