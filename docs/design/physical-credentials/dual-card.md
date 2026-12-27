# Combined Java Card and DESFire credentials

**[On hold](hardware-hold.md).** No [publicly purchasable configuration](public-supply.md) reviewed establishes the complete PassBook Java load, licensed DESFire EV3, simultaneous capacity, independent key control and rights to issue both. A J3R452 EV3C sample could answer a routing question only. No sample or integration is scheduled. Operators that require DESFire retain their own existing credentials.

**Conditional production design.** If both services independently justified one carrier, the preferred design would use one secure controller exposing both environments over the same Type A RF interface and contact access for Java Card administration. Treat each application as a separate authority. The carrier shares a physical lifetime, radio, power budget and issuance record. Same-chip integration does not establish a shared API, memory mapping, trust domain or atomic commit.

## What is actually sold

Evidence reviewed 26 December 2026. A product page documents a configuration offered by its vendor. PassBook has no acceptance result or licence for these products.

| Construction | Example and evidence | Implication |
| --- | --- | --- |
| One controller, contact and contactless | [J3R452.DI](https://www.motechno.com/product/j3r452-di/) offers the two interfaces. Its selectable SCP03 variation 4465 specifies MIFARE None. | “Dual interface” describes transports. A Java-only card may already be dual interface. |
| Developer access plus unspecified DESFire | [United Access J3R180S0X3U](https://www.united-access.com/product/jcop-4-nxp-j3r180-dual-interface-smart-card-df-10-pcs/) lists JCOP 4, GP 2.3 SCP03 with developer keys and DESFire emulation enabled. | Useful comparison for GP management. The listing does not establish native generation, memory split, PICC control or production issuance rights. |
| Two independent ICs, one body | [NEVEN 14216](https://www.neven7.eu/p/j3r452-desfire-ev3-8k-dual-chip-smart-card) lists a contact Java chip plus a contactless EV3 8K, out of stock. Its “JCOP3” and 72 KB description conflicts with other J3R452 listings. | Evidence of a proposed construction only. A phone sees just the RF chip. Reject two independent active 13.56 MHz inlays for ordinary taps due to collision, antenna coupling and ambiguous selection. |
| Licensed implementation on one controller | [Cryptnox EV3 16K White PVC](https://shop.cryptnox.com/product/cryptnox-fido2-piv-smart-card-mifare-ev3-16k-white-pvc/) specifies one P71D600, JCOP 4.5, FIDO2, PIV, separate PIV management domain, DESFire EV3 16 KB and SCP03. Its earlier P71D321 edition uses EV2 4 KB. | Closest finished card for interoperability comparison. PIV administration conveys no right to install another CAP. [Cryptnox explicitly limits FIPS claims](https://cryptnox.com/cryptnox-piv-card-technical-specifications/). NFC signing and VCI require [independent evidence](piv-vci.md). |
| Token implementation | [Swissbit iShield Key 2 Pro MIFARE](https://www.swissbit.com/data/iShield_Key2/Data_sheet_iShield-Key-2-Series.pdf), p. 5, combines PIV-compatible, FIDO2, OTP and EV3. `PK2000IA0000E-2002-1BB-SBB` is the single pack, `-SBT` the tray. [NXP documents the one-chip integration](https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-SWISSBIT-NXP-REIMAGINE-AUTHENTICATION). | USB-A and NFC token. Useful reference for coexistence. No evidence of customer applet installation or a contact card interface. |
| Integrated access badge | Gallagher lists [C297486](https://products.security.gallagher.com/security/us/en_US/products/access-control-hardware/credentials/multi-technology/p/C297486) and [C297487](https://products.security.gallagher.com/security/global/en/products/access-control-hardware/credentials/multi-technology/p/C297487) with JCOP 4.5, EV3 8K and FIDO2.1. C297487 explicitly offers contact login too. | Candidate within an authorized Gallagher deployment. Any application allocation and key rights would require operator approval. |
| Issuer-specific government implementation | France’s [CPS4 health professional card](https://esante.gouv.fr/ens/offre/socle-technique-cps/caracteristiques-cps4) separates contact identity functions from contactless access. Its [version register, p. 4](https://esante.gouv.fr/sites/default/files/media/document/ANS_CPSV4_0016_Note_Identification_version_v1_3_cp.pdf) identifies JCOP 4.5 and DESFire EV3c v1.1 for R4V3/R4V4. | Real deployment with constrained interface routing. It demonstrates why both applets being installed is insufficient. |
| Multiple independent execution environments | [GlobalPlatform managing entity specification](https://globalplatform.org/wp-content/uploads/2018/06/GPC_ManagingEntity_v1.0_PublicRelease.pdf) describes managing multiple contactless card emulation environments. The JCOP [security target](https://commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/NSCIB-CC-2300127-02-STLite.pdf) separately describes optional Secure Box. | Separate silicon, a native compartment, an OS applet and a GP domain are different isolation mechanisms. No evidence the proposed ID-1 card contains two independently controlled secure controllers. |

**EV3C qualification.** The [J3R452 EV3C test card](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=EV3C), SKU 80060017-03, advertises Classic mapping, a four-byte non-unique identifier and about 30,400 B free. That is below the 65,536 B core alone. A future routing test would need existing applications or a separately approved small fixture. Retain the [irreplaceable emulation modules](https://forum.dangerousthings.com/t/j3r452-dual-interface-cards-now-available/28509/1). [NXP support’s comparison](https://community.nxp.com/t5/Multi-Source-Translation-Content/2433573-en-US/ta-p/2433899) describes 2/4/8 KB plus Classic compatibility for EV3C ICs, compared with up to 16 KB for EV3. Do not transpose standalone limits, rights or certification to a licensed JCOP implementation. Require at least 8 KiB native and 16 KiB for the larger layout. EV3C is admissible only with Classic disabled, proven routing and the same qualified operation set.

**Finished card management.** Cryptnox documents [DESFire application creation and key management](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/mifare/quick-start-a-tamper-evident-nfc-tag-sdm-sun.html). Its [remote service guide](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/remote/remote-guide.html) assigns card-manager control to Cryptnox at shipment. The consumer lock discards management access. A separate development reset is for development cards only. Neither establishes authority to load and maintain PassBook in production.

## Can the Java application call DESFire?

Sometimes, on specified platforms. A historical [NXP J3D081_M59_DF / M61_DF security target, p. 12](https://www.commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/0860b_pdf.pdf) explicitly describes configurable DESFire access through Java Card APIs alongside execution and data separation. [MIFARE4Mobile](https://www.nxp.com/design/design-center/software/rfid-developer-resources/mifare4mobile%3AMIFARE4MOBILE) lists specific mobile secure elements and UICCs certified for MIFARE Java Card API versions 2.1 and 2.2. These interfaces have real precedents.

The P71 security target mentions optional MIFARE APIs without making MIFARE security claims. Neither that document nor a Java Card shareable interface grants a third-party applet access to files, key slots or commit machinery. Require the exact library, export file, API access-control policy, developer licence, affected certification boundary, failure semantics and a reproducible test on the proposed mask. Without them there is no such dependency. Even with an approved API, allow at most a purpose-bound provisioning check after separate review. Do not bridge roots, export keys or rely on a transaction spanning environments.

## Routing contract

Three namespaces must remain distinct. [ISO/IEC 14443-4](https://www.iso.org/standard/73599.html) transports the exchange. [ISO/IEC 7816-4](https://www.iso.org/standard/77180.html) and [GlobalPlatform selection](https://globalplatform.org/wp-content/uploads/2018/05/GPC_CardSpecification_v2.3.1_PublicRelease_CC.pdf) govern ISO application selection. DESFire has its own native application namespace. None authenticates the card merely by selecting an application.

| Target | Lab example | Route |
| --- | --- | --- |
| Java Card instance | Presentation `F050424B0101`, purse `F050424B0102` | Full ISO SELECT by name. Only the signed purchase intent may target the purse in a spending flow. |
| DESFire engine on a combined card | Manufacturer-provided route, if needed | May be an explicit OS applet AID, first-command dispatch or default application. Pin the qualified recipe per lot, OS, reader and transport. |
| DESFire tenant application | ISO DF name `F050424B0201` or native AID `0x504201` (wire `01 42 50`) | Use direct ISO selection only where routed. Otherwise select the engine then the native application. Confirm its expected key and protected record. |

Names above are private synthetic examples. Allocate production names through the relevant registrar and issuer. Never assume that the tenant DF name itself dispatches through the Java Card OS.

**Two documented counterexamples.** In the [public CPS4 DESFire specification, §§3.6.1–3.6.5](https://esante.gouv.fr/sites/default/files/media/document/ANS_CPSV4_0010_desfire_v02_cp.pdf), the platform may dispatch an initial DESFire command implicitly. An earlier failed ISO SELECT consumes that opportunity. Explicit engine selection on channel 0 can recover. Simultaneous selection on a second channel is restricted. In [Cryptnox CLI 1.3 troubleshooting](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html), DESFire defaults at connection, a prior Java selection can require a fresh presentation, and ISO SELECT after native commands may depend on the presence of Le. Both findings concern specific products. A PC/SC reconnect alone is insufficient unless the reader proves it resets the field as needed.

| Qualification fixture | Required behavior |
| --- | --- |
| Cold Type A RF, first command under reader control | Select only the prescribed environment and tenant. Validate the full transcript and authenticated response before service. |
| Phone has selected NDEF or tried an absent AID | Use an explicit qualified reselect on channel 0. Otherwise request field removal and start a new session with the correct initial filter. Repeating the same obstructing OS probe is unsupported. |
| Java → DESFire, DESFire → Java, success and absent-name variants | Record separately whether reselect works without reset. Test both SELECT encodings, interface changes and power loss. Fresh authentication on every route. |
| Multiple cards, reader contention, ambiguous status or RF loss | Halt. Never try a UID path. Query only the original operation’s status after any possible write. |
| Legacy terminal issues native DESFire first | Contract and test the exact first frame, selection, secure messaging, transaction timing and receipt verification with its owner. Otherwise provision an operator-issued standalone card. |

The operational rule is **one environment per action**. A staff door can target DESFire while public skating uses Java presentation. The door never waits for Java. An enrollment station may use separate contact and RF passes, with reacquisition, if it can prove custody of the same carrier. A phone cannot compensate for an OS that never exposes a required route. See [reader policy](reader-architecture.md).

### Representative route decisions

This alternate rink has existing DESFire staff doors. The [conditional rink example](credential-selection.md) assumes Java A-staff. All commands here are synthetic selectors. The authenticated exchanges follow the linked specifications. A successful SELECT is only a routing result.

| Rink context | Example first command with reader control | Next decision |
| --- | --- | --- |
| Public skating | `00 A4 04 0C 06 F0 50 42 4B 01 01` | After selection, use the [Java presentation protocol](java-card.md) under rink entry policy. Resolve the season membership independently of the employee credential. |
| Staff entrance | `00 A4 04 0C 06 F0 50 42 4B 02 01` only on a qualified direct-DF route | Run [EV3 authentication and protected reads](desfire.md) for the staff application. Where only the engine route works, use the qualified engine selector and native AID instead. The protected controller decides access. |
| Authorized concession purse purchase | `00 A4 04 0C 06 F0 50 42 4B 01 02` | The purse verifies purchase authority and consumes only its assigned allocation. Recover a lost response on this same application and generation. Never charge a linked account as an automatic retry. |

## Issuance and binding

Maintain a signed, restricted issuer manifest with each lot and a verified per-carrier completion record. This synthetic excerpt shows an enrolled card. The factory record identifies environments and omits the credential references. An environment may hold many credentials. Keep subsequent issuer-specific credential attestations separate from the immutable lot record. A production envelope also authenticates the schema, component hashes, issuer, mode, lot, time, policy revision and all component receipts.

```json
{
  "carrierId": "019b76da-ac00-7000-8200-000000000001",
  "mode": "test",
  "manifestVersion": 3,
  "lotId": "019b76da-ac00-7000-8200-000000000002",
  "routeProfile": "lab-explicit-v1",
  "components": [
    {
      "system": "java",
      "environmentId": "019b76da-ac00-7000-8200-000000000007",
      "aid": "F050424B0101",
      "credentialId": "019b76da-ac00-7000-8200-000000000003",
      "keyRef": "test-java-17",
      "generation": 1,
      "receiptId": "019b76da-ac00-7000-8200-000000000004"
    },
    {
      "system": "desfire",
      "environmentId": "019b76da-ac00-7000-8200-000000000008",
      "nativeAid": "504201",
      "dfName": "F050424B0201",
      "credentialId": "019b76da-ac00-7000-8200-000000000005",
      "keyRef": "test-door-03",
      "generation": 2,
      "receiptId": "019b76da-ac00-7000-8200-000000000006"
    }
  ]
}
```

1. An issuer-controlled fixture isolates one card through the whole job. Match supplier-signed component association to inventory and verify each component independently. Prefer attested binding to the same die if the supplier offers a verifiable mechanism. A UID match, similar timing or two successful taps cannot prove a common die. Without attestation, record manufacturing custody as the basis of association.
2. Establish issuer GP keys in an HSM and separately personalize the DESFire PICC and issuer application keys. Verify Java challenge responses from generated keys and authenticated DESFire file read-back. Use separate job steps, nonces and receipts. A reset during a key change requires privileged status reconciliation before further writes.
3. The broker maps each verified component to the same restricted carrier and different issuer-specific credentials. Confine the evidence that joins them to the issuer. Put neither carrier ID nor another issuer’s alias on public RF paths. Treat fixed UIDs on partner stock as residual cross-reader correlation requiring explicit acceptance.
4. Activate the components in a guarded backend batch after the required proofs arrive. Deliver offline grants or controller enrollment only after activation. Ship no usable offline rights on blank or partially commissioned stock. Customer enrollment can claim an already bound carrier through an authorized component. It cannot add an unrelated second card as another component.

Map the private carrier to `carriers`, independently versioned components to `carrier_environments`, then issued keys and audiences to `issued_credentials` and `credential_bindings` as described in the [domain model](domain-model.md). Reject a completion receipt for another lot, job, generation, mode or reader. If the authority commits while the station loses its acknowledgment, retrieve the signed result for that job. A second activation must return the same result without creating another assignment.

## Isolation, recovery and space

| Event | Decision and recovery |
| --- | --- |
| One provisioning step committed, next unknown | Keep inventory quarantined. Verify completed steps by authenticated read-back and receipt, resume only the missing step. On association mismatch revoke both and return to issuer custody. |
| One side revoked, expired, full or unavailable | Reject its operations. Another independently authorized service may continue. No transparent migration of a grant, ticket or offline allocation. Rotate Java keys through its issuer domain and DESFire keys via its own key sets and authorized PICC/application procedures. |
| Card reported lost or common controller compromised | Suspend the carrier and all descendants in one control-plane decision. Fan out idempotent per-component disable and deny-list updates. Track each controller’s acknowledgment and offline exposure through expiry. Remote revocation cannot erase an absent card. |
| Application or OS change | Update components separately under maintenance status. Re-test the initial route and free space of both after either change. On failed verification quarantine, preserve outstanding monetary exposure and reissue under new generations. |
| Disconnected operation | Java can verify a scoped presentation against a cached grant. DESFire needs a locally authorized verifier with appropriate key custody. Each can work independently within policy. Never issue the same mutable offline right to both. Reconcile each receipt in its own domain. |

Program to two **measured** ceilings. For a future combined build require 262,144 B Java NVM after all platform options and an independent DESFire allocation of 8,192 B, or 16,384 B where the native layout needs it. The bounded Java-only J3R180 calculation conveys no simultaneous native capacity. Proprietary implementation overhead, directory entries, keys, backup copies and journal space consume real resources. Verify [Java](java-card.md) and [DESFire](desfire.md) high-water cases simultaneously with the second environment full and after deletion, rotation and update. No borrowing across ceilings. If a tenant cannot fit, keep its service online, offer another medium or decline its offline enrollment. Protect already issued services.

| Sizing case | Java including expansion | Native including global reserve | Conditional fit |
| --- | ---: | ---: | --- |
| Small | 143 KiB | 1,360 B | A combined build adds little without a native application requirement. |
| Medium | 212 KiB | 4,848 B | Both fit the proposed 256 + 8 KiB budgets on paper. Test the real native metadata cost. |
| Large | 254 KiB | 11,488 B | Require 16 KiB native. Only 2 KiB Java margin beyond the expansion reserve. |

If both technologies later qualify independently and cannot coexist, separate Java and operator EV3 credentials remain an alternative. An 8 KiB combined profile may serve the smaller native layout. A split contact-only Java chip with RF-only EV3 cannot preserve phone presentation of both environments.
