# Desktop, PC/SC and the ACR1555U

**Decision.** Keep the existing `/scan` operator workspace. A customer can review a [Person sharing request](customer-consent.md) without a smart-card reader, extension or new desktop application. For contactless qualification use the owned ACR1555U over USB first. The ACR1552U is a candidate for additional wired stations. A proposed signed local host and narrowly authorized browser extension handle PC/SC. A native UI can use the same host where an extension is unsuitable.

[Java Card, DESFire EV3 and dual credentials are on hold](hardware-hold.md). The following contact-reader, applet, dedicated SAM and protected-write scenarios preserve earlier technical findings. They incur no active purchase, implementation or release requirement. A listed transport capability alone never enables a service.

## Proposed private desk and customer handoff

Use `src/web/scan/operator/workspace/workspace.tsx:OperatorWorkspace` and `operator/record/record.tsx:RecordScan` under the same scanner root. An authenticated operator selects the intended person and current assignment under the organization's policy. The operator may see only [authorized fields and history](operator-history.md). A successful scan never creates a disclosure grant.

| Station | Customer experience | Privacy boundary |
| --- | --- | --- |
| Staff touchscreen | Present regular facing for a handed-over device or rotate the whole consent surface 180° for a flat counter. Show recipient, purpose, duration, requested outputs and **Accept** / **Decline**. | Close private overlays. Hide the record, activity rail, search and shortcuts from display and accessibility traversal. Stop card, camera and wedge input. Cancel deferred keys in `operator/use-operator-keys.ts:useOperatorKeys` and `operator/keys-gate.ts:QuietGate.cancel`. Give initial focus to the heading. |
| Desktop with visitor-facing monitor | Keep the monitor on a neutral status. Direct the customer to their own authenticated **My passes → selected pass → Sharing**, or to a separately paired [Kiosk](embedded-readers.md) if supported. | A second display, screen mirror or native accessory cannot make decisions. Do not move the operator session, a profile photo or a reusable sign-in token to it. |
| No safe handoff | Offer a private alternative under the current policy. | If the terminal cannot isolate operator controls or prevent scanner keystrokes from activating a choice, disable shared-device decisions. Do not let staff answer for the customer. |

Follow the [consent protocol](consent-protocol.md) for the acting customer and exact request. Keep field lists, owner proof and grants out of the extension, PC/SC host and reader journal. End the physical card transaction before the customer takes control. On tab loss, device replacement, session expiry or operator change, blank the interaction and invalidate input ownership. Recover an uncertain answer from the service by its original ID. Restore private data only after authorized staff regain control. No new permission is available offline.

### A previous refusal

Use a neutral desk referral on the public surface. A new tap, a second card or an alternate credential must not silently retry a refused request. In the private workspace, check the operator's authority, current organization, pass, beneficiary and presentation scope before showing allowed actions. Audit the chosen action with its scope, actor and request revision. Keep the original refusal and exclude field values from logs.

| Operator action | Effect |
| --- | --- |
| **Add to this card only** | Record permitted information the customer supplies at this desk against this organization's selected pass, beneficiary and current card assignment on the server. Do not read hidden Person fields, update the central profile, write the tag or propagate this information to another card. |
| **Reset consent check** | Explicitly open a fresh request for the customer under current terms. The previous revision remains closed. Only the customer can answer. |
| **Skip for this person** | Record an allowed exception limited to this beneficiary and issued pass. It releases no information, waives no mandatory check and has no effect on another party member. |

If no action is authorized, leave the dependent service unresolved and explain the available private alternative. Do not substitute a staff PIN, a door override or a fabricated value. The desk resolution and any later admission are independently authorized.

## Public acquisition and software boundary

These are individual listings checked on **2026-12-26 UTC**, before tax and shipping. They establish retail access. No order was placed. Record the actual model suffix, revision, driver and firmware before use.

| Use | Model and public purchase evidence | Standard software path |
| --- | --- | --- |
| Existing desk or development | [ACS ACR1555U](https://store.acs.com.hk/products/622/acr1555u-secure-bluetooth%25C2%25AE-nfc-reader/smart-card-readers/), USD 74 replacement, listed available. The technical sheet names A1. The storefront leaves hardware revision unspecified. | USB CCID, desktop PC/SC. No Bluetooth pairing or EVK needed. |
| Additional desk or fixed event lane | [ACS ACR1552U](https://store.acs.com.hk/products/575/acr1552u-usb-nfc-reader-iv/smart-card-readers/), USD 68. [ACS](https://www.acs.com.hk/en/products/575/acr1552u-usb-nfc-reader-iv/) identifies USB-A **M1** and USB-C **MF**. [SCB](https://www.scbsolutions.com/express/index.php?manufacturers_id=23) listed both [M1](https://www.scbsolutions.com/express/product_info.php?manufacturers_id=23&products_id=223) and [MF](https://www.scbsolutions.com/express/product_info.php?manufacturers_id=23&products_id=224) in stock at USD 53.75 each. | Buy the reader alone. Use its contactless interface. Qualify each variant for UID reporting, NDEF APDUs, field behavior and latency. The separate SDK kit and a SAM are unnecessary for hosted SUN. |
| Deferred contact study | [ACS ACR39U-UF](https://store.acs.com.hk/products/422/acr39u-uf-smart-card-reader/application/), USB-C, USD 27, listed available. | PC/SC contact, separate slot. No RF. |

Prefer the OS class driver on Windows or macOS. On Linux use distribution packages for [pcsc-lite](https://pcsclite.apdu.fr/) and [libccid](https://ccid.apdu.fr/). Its [untested reader list](https://ccid.apdu.fr/ccid/shouldwork.html) includes ACR1552 1S contactless and SAM interfaces from 1.5.3. Verify USB identifiers and real insertion, removal and transfer behavior on the selected OS image. Do not infer equivalent ACR1555U support. Where a vendor driver is required, use a signed public package under its end-user terms. Avoid redistributing it without corresponding rights. If a target requires private software terms, select a qualified public alternative or keep the phone path.

## What is already usable

The two inspected revisions have the same Python station. `sdk/python/src/passbook/station/_card.py` uses `pyscard` for `pcsc_readers`, `pick_reader`, `PcscReader` and `_PcscCard.transmit`. `_loop.py` (`run`) waits for placement and removal. `_relay.py` (`program_tag`, `_drive`) selects NDEF, obtains the NTAG version, signature and initial authentication response, then calls `Relay.start` on `/api/v1/nfc/tag-programs`. Authentication, optional reauthentication and probe, ordered script, `read_url` and `Relay.result` implement the read-back flow. Interruption leads to best-effort abort and server-assisted resume on the next hold.

`docs/developers/guides/tag-station.md` explicitly calls this preview, requires a Live `nfc:program` key and names ACR1252U and ACR1552U. The guide gives no ACR1555U acceptance result. Reuse its transport tests in `sdk/python/tests/test_station.py` and the existing job semantics. Keep the privileged station separate from a front desk. A scanner browser must never obtain the station key or use the relay to drive arbitrary commands.

The current browser's `src/web/scan/input/native-readers.ts` and `src/web/scan/input/reader/reader-source.ts` consume a native bridge. There is no cross-platform PC/SC service in that path. Android's `UsbReaders.java` implements a CCID client for the contactless slot. The [Android](android.md) and [iOS](ios.md) chapters separate that support from the proposed mobile BLE adapters.

The station's [pyscard package](https://pypi.org/project/pyscard/) publishes LGPLv2+ metadata. Keep the Python integration as a separately installed station dependency and review the actual release's license, notices and distribution obligations if bundling. An event reader calls the platform PC/SC API directly and needs neither this package nor a programming key.

## ACR1555U-A1 evidence

Vendor documents and downloads were checked on **2026-12-26 UTC**. These are specifications, with no physical measurement of the owned device.

| Item | Documented capability | PassBook qualification |
| --- | --- | --- |
| Hardware revision | [ACS reference manual v2.02, section 1.1](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf) identifies Rev 1, Nov 2024, serial prefix RR629, manual 1.x. Rev 2, Jan 2026, RR662, has enhanced battery life and the v2 manual. | Inventory the actual revision, USB descriptors, firmware and driver. The ACS download identifier can return the current PDF even for a URL naming an older version. Obtain the matching manual for Rev 1. Pin a qualified combination and retest upgrades. |
| RF | [Technical specification](https://www.acs.com.hk/download-manual/14197/TSP-ACR1555U-A1-1.09-EN.pdf) lists ISO 14443 A/B parts 1–4, ISO 15693, ISO 18092, FeliCa, MIFARE and NFC tag types 1–5. It gives up to 848 kbit/s for ISO 14443 and up to 50 mm depending on tag. | Qualify field geometry and actual tap times. Anticollision alone does not promise a multiple-card warning. The reader also has an emulation mode. Disable it for scanning. |
| Host | [ACS product and download page](https://www.acs.com.hk/en/products/622/acr1555u-secure-bluetooth%C2%AE-nfc-reader/) lists USB-C, USB full-speed CCID, BLE 5.2, rechargeable battery, USB firmware upgrade and Bluetooth keyboard mode. | Select CCID or authenticated BLE reader mode. HID produces keystrokes only. Require power and cable validation for long sessions, firmware inventory and an upgrade rollback or replacement plan. |
| APDU | Manual sections 2, 5.5.1–2, 5.5.3.1 and 5.5.4 cover extended APDUs up to 64 KB, identifier pseudo-APDUs, ISO 14443-4 transport and a distinct ISO 14443-3 pass-through command `FF 00 00 00` requiring FW 1.3.1. | Validate command and response limits across the entire stack. Prefer short APDUs. The raw command floor applies to that feature only. The current web relay has much smaller limits. |
| SAM | The technical specification lists one standard SIM-size contact slot, ISO 7816 T=0/T=1 and classes A/B/C. Manual section 2 lists only class A. Section 5.4.1 says ACOS6-SAM is included only in the SDK package. | Treat the owned reader as having **no provisioned SAM** until verified. Confirm electrical classes for this revision and the selected module. Require authorized host access, issuer configuration, recovery and timing tests. A full-size card cannot use this slot. |

The [reference manual](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf) describes separate USB endpoints in section 4.3.2. The contactless interface uses EP1 bulk and EP2 interrupt, the SAM uses EP3 bulk. In the BLE protocol, section 5.2.3 assigns slot `00` to the contactless interface and `01` to the SAM. Discover the actual USB interfaces or OS logical readers. Do not map USB by copying the BLE slot number. Verify simultaneous PICC and SAM operations and the order of resets.

**PassBook-specific firmware gate.** In the Android shell `UsbReaders` reads the firmware string and `protocol/ReaderModel.passThrough` returns true only for a recognized ACR1555U reporting at least 1.3.1. In fetched main, `src/web/scan/platform/key-runtime.ts:usbKeyReader` and `src/web/scan/tag-job/caps.ts:buildCaps` require this flag on a ready USB slot. The capability report also checks the hold, programming and blank-keying features. A missing firmware string can therefore suppress programming even where ordinary ISO-DEP reads work. The Python station has its own transport. Require each path to qualify independently.

The [MIFARE SAM AV3 data sheet, pages 1–4](https://www.nxp.com/docs/en/data-sheet/MF4SAM3X_S.pdf) lists ISO 7816 T=1 classes A/B/C and DESFire EV3 support. Those match candidate interface requirements. Require a finished SIM-size SAM with issuer control. NXP's `MF4SAM3X84/9BA659` denotes a tape module and carries a PCM1.5 manufacturing transition notice. Qualify the actual finished product, exact commands, host authentication, keys, library licensing and driver coexistence. An ACOS6-SAM supplied with a development kit cannot establish this compatibility.

The same manual's sections 5.5.2 and 5.5.8 describe a critical routing constraint. Windows smart-card Plug and Play can send commands on insertion. DESFire's first command may fix wrapped versus native mode until reset. Use ISO-wrapped mode throughout where supported. Inspect the on-air sequence before attributing a failed selection to the card. Test any OS middleware, smart-card login and PIV discovery in the deployment image. Use a controlled reader host for routes needing a first command that the OS cannot guarantee.

### Published software and missing work

Versions are observations from the [ACS download catalog](https://www.acs.com.hk/en/products/622/acr1555u-secure-bluetooth%C2%AE-nfc-reader/). They are candidate baselines, without a claim that later or older builds are interoperable.

| Host | USB | Bluetooth APDU access | Deployment |
| --- | --- | --- | --- |
| Windows | PC/SC installer 1.0.6.2 contains driver 1.0.6.0. Compare with the in-box driver. | BLE PC/SC driver 1.0.3.1 listed. | Start with USB. Verify reader names, SAM exposure, reset, Plug and Play and driver signing. |
| macOS | ACS PC/SC package 1.1.13 listed. Test system CCID support first. | No macOS BLE PC/SC package identified on this listing. | USB and a signed, notarized host. Verify permissions and Apple silicon support for the exact package. |
| Linux | ACS PC/SC package 1.1.13 listed. Validate the selected `pcscd` and CCID stack. | No Linux BLE PC/SC package identified on this listing. | USB with restricted service and device access. Qualify reconnect on the deployed distribution and architecture. |
| Android | USB EVK 1.1.8 listed. Existing code owns CCID directly. | SmartCardIO EVK 0.6.2 lists extended APDUs. | Preserve the USB implementation. Add distinct BLE and SAM drivers. |
| iOS/iPadOS | No PassBook implementation. Test OS CCID slot exposure on eligible USB-C hardware. | SmartCardIO EVK 0.7.0 lists iOS 15+ and extended APDUs. | Prefer built-in iPhone NFC. Qualify BLE for desks and iPads, then evaluate USB independently. |

The [ACS mobile library guide](https://www.acs.com.hk/download-manual/14206/USR-ACS-lib-update-guide-IOS-Android-V1.01-EN.pdf) identifies Android `acssmcio` and `smartcardio` AARs and iOS `ACSSmartCardIO` and `SmartCardIO` frameworks, including OpenJDK-derived components. Before inclusion, obtain supported binaries, redistribution and notice terms, security update commitments and any gated BLE authentication documentation. Public EVK listings alone do not establish production licensing. The packages were not installed or exercised.

For BLE, bind a station to one approved device through supervised pairing and proof of possession. Require authenticated link protection on reconnect and application-level card authentication. ACS describes mutual authentication in section 5.2.5 and warns that incorrect authentication keys can render the reader unusable. Require a vendor-supported provisioning and replacement procedure with per-device credentials before changing settings. Do not rely on a shared factory setting, device name or Bluetooth address. Keep key injection on controlled wired equipment.

### What this reader can replace

| Task | Candidate use | Missing dependency or limit |
| --- | --- | --- |
| Basic | Read supported stable IDs through PC/SC or the existing Android adapter. Read Type 2 where the transport supports the required frames. | Qualify UID format and byte order per family. A keyboard path can carry a string only. |
| TrueTags | Read Type 4 NDEF on NTAG 424 DNA. Evaluate the Python station over USB for fresh stock, resume and read-back. | SUN verification and personalization still require the authorized verifier and program job. Verify chained responses, counter behavior, field loss and RF reset. |
| Java Card and GlobalPlatform · on hold | Exchange ISO 7816-4 APDUs with an ISO-DEP card. Use authorized management tooling over contactless only if the card issuer permits it. | SCP03 support, keys, installation rights and permitted interface belong to the issued product. Use contact for contact-only administration. |
| DESFire and dual · on hold | Wrapped DESFire and explicit Java selection are candidates on the same antenna. | Qualify each first-command route and any field reset. Verify SAM or service integration. Do not assume inter-environment calls or an atomic update. |
| Enrollment | Inspect stock or verify a TrueTag under a scoped job. A later protected application could be activated or updated by an approved host. | A personalizer still needs controlled stock, secure key services, authorization, audit and verification. |
| Personal signing | Candidate for contactless PIV secure messaging and VCI in a separate client. | Require the exact card, applet, policy, middleware and [fresh 9C NFC signature test](piv-vci.md). No trusted PIN pad or document display is specified. Use trusted host UI or a dedicated signing reader. |
| Wallet and payments | Treat as a proprietary credential transport for an authorized purchase by reference. | No basis for ordinary EMV acceptance, approved VAS or Smart Tap service, or transaction confirmation from the reader alone. Even [WalletMate II certification](https://www.acs.com.hk/en/products/641/walletmate-ii-mobile-wallet-nfc-reader-apple-vas-google-smart-tap-certified/) leaves issuer integration and the PassBook verifier to be provided. |

If a full-size contact study resumes, candidates are the [ACS ACR39U-UF](https://www.acs.com.hk/en/products/422/acr39u-uf-smart-card-reader/) for USB-C or [ACR39U-U1](https://www.acs.com.hk/en/products/302/acr39u-smart-card-reader/) for USB-A. Both are PC/SC contact readers supporting T=0/T=1. A trusted PIN-entry requirement calls for a separate verified PIN-pad product. Doors, transit, unattended payment and industrial issuance have different environmental, safety, throughput and certification requirements. See [dedicated readers](embedded-readers.md).

## Fixed TrueTag lane

Pre-arm one admission transaction with a signed stock profile and warm authenticated service connection. One native host owns the contactless slot and runs the following fixed sequence without page, HSM or network round trips between commands. This is a proposed optimization for known issuer stock. General `src/web/scan/input/reader/read-type4.ts:readType4` reads the capability container (CC), NLEN and body separately and remains appropriate for uncharacterized tags.

At personalization and fleet qualification, verify the actual CC, public read access, file mapping, message length, URI format and SDM configuration. Pin them to an immutable layout revision. [NXP NT4H2421Gx pp. 10, 35 and 79–80](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) gives the default E104 mapping, 256-byte file, default MLe of 256, counter behavior and ISO read semantics. Require a tested response capacity including status and a short exact read within the commissioned MLe. A changed template, host length, stock or reader firmware needs fresh qualification.

| Step | Synthetic host exchange, hex | Acceptance |
| --- | --- | --- |
| Capture activation UID | `FF CA 00 00 00` on qualified ACS firmware | Reader pseudo-APDU as in `read-tag.ts:readTag`, [ACR1552U §5.3.3.1](https://www.acs.com.hk/en/download-manual/13473/REF-ACR1552U-Series-1.06.pdf) and ACR1555U §5.5.3.1. Accept equivalent trusted activation metadata only from this same card session. Retain the observed fixed UID for verification. |
| Select NDEF | `00 A4 04 00 07 D2 76 00 00 85 01 01 00` | Approved SELECT form and successful status. No other application probes. |
| Select file 02 | `00 A4 00 0C 02 E1 04` | Require successful status for the pinned file. Omit E103 discovery on this route. |
| Capture one file image | `00 B0 00 00 57` | Exactly 87 bytes and `90 00` for this example. Check NLEN and record boundaries. Close promptly. |

The example uses `src/worker/modules/nfc/ntag424/sdm-layout.ts:sunTemplate` and the synthetic `sim/fixtures.ts:testPlan` values `passbook.mobile` and `k0000001`. The record starts `00 55 D1 01 51 55 04` including NLEN. The 80 ASCII bytes after the URI prefix contain the host, path, slug, separators and dynamic fields. Derive the expected Le from the commissioned profile. Never assume 87 bytes for another layout. Count **three card commands and one reader UID request** on this route, plus host scheduling, activation, transport and disconnect. Trace unsolicited OS polling separately.

Do not retry a partial read, split it across presentations or silently switch protocols. Release the handle and tell the visitor when removal is safe. A PC/SC disconnect alone proves neither RF power-down nor physical removal. Latch this presentation through removal and final disposition. Preserve the fixed-ID check from `nfc/systems/sun.ts:verifySunTap` on main. Authenticate the message and enforce counter freshness at the designated [organization or shared-card verifier](reader-architecture.md). Never derive the observed UID from the URL to satisfy a fixed-ID check. The release cue cannot pulse a turnstile. Measure against the [fixed-lane budgets and failure cases](venue-speed.md) before advertising throughput.

## Browser to native service

Adopt the [PC/SC interface](https://pcscworkgroup.com/specifications/) behind a signed local application running as the signed-in station user. Use WinSCard on Windows, the system PC/SC framework on macOS and [pcsc-lite](https://pcsclite.apdu.fr/api/group__API.html) on Linux. Respect [macOS smart-card integration](https://support.apple.com/guide/deployment/intro-to-smart-card-integration-depd0b888248/web) and avoid claiming the operator's login reader. A dedicated kiosk can run the same core under a restricted service account with one approved UI.

Use `SCardListReaders` and `SCardGetStatusChange` for approved slots, `SCardConnect`, bounded `SCardBeginTransaction`, `SCardTransmit`, `SCardEndTransaction` and `SCardDisconnect`. Distinguish host errors, card status and verified business receipts. The PC/SC transaction serializes access to a card handle. [Windows resets an idle transacted card after five seconds](https://learn.microsoft.com/en-us/windows/win32/api/winscard/nf-winscard-scardbegintransaction). Collect choices before the physical commit, release on timeout, and authenticate again after any reset. Never infer rollback of a card write from a disconnected handle.

### Establish the browser and host session

```mermaid
sequenceDiagram
    participant UI as Paired /scan tab
    participant Ext as Managed extension
    participant Host as Signed reader host
    participant Auth as Cloud or delegated authority
    UI->>Ext: Open scanner session
    Ext->>Host: Native message with browser-verified context
    Host-->>Ext: Signed reader challenge
    Ext-->>UI: Challenge bound to this tab
    UI->>Auth: Paired scanner session and challenge
    Auth-->>UI: Signed authorization bound to reader
    UI->>Ext: Scoped authorization
    Ext->>Host: Forward for independent verification
    Host->>Auth: Prove reader possession over authenticated channel
    Auth-->>Host: Signed policy
```

### Read one credential

Once the signed policy is in place, the page can request the intended operation. A change to the authenticated scanner session, origin or paired host invalidates the authorization first.

```mermaid
sequenceDiagram
    participant UI as Scanner tab
    participant Ext as Extension
    participant Host as Reader host
    participant Auth as Authority
    participant Card as PC/SC slot
    UI->>Ext: beginCredential with authorized intent
    Ext->>Host: Bound request and sequence
    Host->>Card: Select and authenticate one application
    Host->>Auth: Evidence for this intent
    Auth-->>Host: Decision or write reservation
    opt Deferred protected-card study only
        Host->>Host: Persist prepared step
        Host->>Card: Authorized commit
        Card-->>Host: Receipt or response loss
    end
    Host->>Host: Record receipt or pending recovery
    Host-->>Ext: credentialResult projection
    Ext-->>UI: Match original document and transaction
```

1. **Install and pair.** The signed host generates a non-exportable device key where available. Pair it through the existing scanner administration flow with a short-lived, single-use challenge displayed by the host. An authorized operator confirms scanner, organization, mode, physical reader and site. The authority binds a reader certificate to those limits. The host uses authenticated TLS with its registered key to fixed service endpoints. The scanner session and staff authorization remain separate requirements.
2. **Constrain browser access.** A managed Chromium extension declares [`externally_connectable`](https://developer.chrome.com/docs/extensions/reference/manifest/externally-connectable) for the exact production site. Check browser-supplied sender origin, URL normalized to the approved `https://passbook.mobile/scan` route, top-level frame, tab, document ID and active profile on connection and dispatch. Bind to one visible tab. Reject nested, opaque, private, untrusted or navigated contexts. Use a separate extension identity, trust roots and host profile for Test. The [Native Messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) allows only the installed extension ID. No listener on a TCP port. A separate privileged service, if necessary, accepts only authenticated OS peers on a restricted local pipe.
3. **Bind the session.** The host creates a nonce and signs its reader identity and session request. The paired page obtains a short-lived signed authorization binding that nonce, scanner, origin, reader, session, mode, epoch and allowed purposes. The host verifies it independently against a pinned authority. Only an opaque local lease handle, monotonically increasing request number and a bounded result travel back to the tab. Reject a stale nonce, repeated sequence with changed content, wrong document or expired lease. A duplicate transaction with the same content returns status. The extension cannot authorize a business operation by itself.
4. **Limit commands.** Expose capability summary, `beginCredential`, `cancelCredential` and status by transaction ID through the [shared interface](reader-architecture.md). Use strict versioned schemas and a proposed 16 KiB control message limit. Resolve approved payloads from the authority directly. Disallow raw transmit, reader control, arbitrary paths and URLs, display injection, key export, PIN or document signing. Recheck signed intent and user authority at commit. For a protected card operation, obtain any required transaction confirmation through a trusted channel independent of page text. Person sharing remains with the account service.
5. **Handle loss.** If extension, tab or session disappears, invalidate the lease. Stop polling and keep a possible commit pending. A reconnected UI can only retrieve that station's authorized result. With no internet use a signed venue delegation. Isolated operation requires a pre-enrolled local host, valid cached policy, local staff authentication where required, secure time and a durable journal. If local authentication or the page cannot cold-start, use the approved native UI or refuse. Never grant an offline browser a new station pairing.
6. **Contain compromise.** Minimize host privileges. Restrict native binaries and manifests to trusted installation paths, verify updates and maintain a minimum approved version. Rate-limit calls. Keep personal data, cryptograms, APDUs, UIDs, station keys and payment information out of browser storage, logs and crash reports. Record only state, route, duration, error code and opaque transaction references under the applicable retention rules.

For ordinary Chrome installations publish the narrowly scoped extension through the [Chrome Web Store distribution route](https://developer.chrome.com/docs/extensions/how-to/distribute/install-extensions) and install the signed native host separately. Allow for store review. No enterprise policy enrollment is assumed. Keep the native client available when extension distribution or browser controls fail qualification.

The page may be compromised even at a permitted origin. The explicit authorization, native policy check, trusted customer confirmation and independent transaction journal bound that risk. A compromised operating system still warrants reader revocation and assessment of all unreported transactions. Exclude unmanaged desktops from offline financial authority.

### Deployment alternatives and acceptance

Keep the normal web app for camera, barcode and legacy NDEF. [Chrome 143's Web Smart Card API](https://developer.chrome.com/release-notes/143) targets Isolated Web Apps. It does not grant PC/SC to an ordinary hosted scanner. Revisit this alternative for managed installations with equivalent origin, key, consent and journal guarantees. [Mozilla native messaging](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging) uses a different host manifest and needs a separately qualified page bridge. Use a signed native client on unsupported browsers.

Add a desktop transport next to `src/web/scan/platform/native-runtime.ts` and negotiate ownership through main's `page-bridge.ts`. Keep framing tests beside `src/shared/contracts/credential-bridge.ts` and reuse `tools/check-reader-vectors.ts` for cross-runtime fixtures. Test a second tab, navigation, revoked device, copied lease, nested frame, changed amount, oversized request, unsigned host, interrupted card update, hostile reader response and a crashed host. A request outside the lease must cause zero card I/O. For each approved driver, verify insertion, removal, exclusive access, reset, selection order, short and extended boundaries, SAM co-use, disconnection after commit and recovery after OS restart. Record unsupported combinations explicitly.
