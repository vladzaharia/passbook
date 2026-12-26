# Card platforms and procurement baseline

**Decision, 26 December 2026.** Standardize the programmable family on a dual-interface ID-1 card. Request the same controller and OS for the Java-only and combined editions. Buy a licensed DESFire implementation on the combined edition only when a participating system actually needs DESFire. Keep standalone EV3 as the small, interoperable option. Product and standards evidence below comes from published documents. No sample has been measured for PassBook.

## What the names specify

A controller, card OS, configured mask or image, applet package, inlay and finished product are different order items. The issuer needs rights to the last four. An ISO/IEC 7816 contact module on the surface says nothing about which applications the operating system exposes over NFC.

| Choice | Documented evidence | PassBook disposition |
| --- | --- | --- |
| NXP SmartMX3 P71D600, JCOP 4.5 | [NXP’s Swissbit account](https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-SWISSBIT-NXP-REIMAGINE-AUTHENTICATION) identifies this combination under JCOP ID 2 with DESFire EV3 on one secure element. | Proven family combination, custom integration needed for our applications. |
| NXP JCOP ID 2 | [NXP fact sheet, p. 2](https://www.nxp.com/docs/en/fact-sheet/JCOPID2A4FS.pdf) lists Java Card 3.0.5 and GlobalPlatform 2.3. Secure Biometrics offers 250/350/450 kB, the Secure Element Management Service (SEMS) variant 350/450 kB. Both list optional MIFARE including EV3. | Specify the updatable SEMS edition at 450 kB. Require supported field servicing and a contractual rollback/reissue path. Ordering the edition alone grants no update credentials. |
| NXP SmartMX3 P71D321, JCOP 4 | [Controller options](https://www.nxp.com/products/SMARTMX3-P71D321) include DESFire EV2. [Secure ID OS brief, p. 2](https://www.nxp.com/docs/en/brochure/JCOP4SECIDAPPA4.pdf) describes up to 180 kB before extras and optional EV2 up to 8 kB. [J3R180](https://www.motechno.com/product/j3r180-dual-interface/) is a smaller development alternative. | Compatibility reference for EV2 fleets. Controller options may exceed OS options. Insufficient for the full memory target. |
| NXP JCOP Pay / PayPlus | [NXP](https://www.nxp.com/products/security-and-authentication/jcop-for-payment-and-identity/jcop-pay%3AJCOP-PAY) lists 200/450 kB respectively and DESFire EV3 with Classic on PayPlus. | Reconsider with a sponsoring payment issuer only. Payment acceptance and delegated applet rights need separate approvals. |
| Infineon SECORA ID V2 | [Product brief](https://www.infineon.com/assets/row/public/documents/30/45/infineon-secora-id-v2-final-productbrief-en.pdf) gives SLC38, Java Card 3.1 Classic, GP 2.3.1, dual-interface module option. | Second-source Java-only tender. Verify memory, exports, key ownership and servicing. No combined EV3 claim here. |
| Thales SafeNet IDCore | [Thales](https://cpl.thalesgroup.com/access-management/idcore-java-card) distinguishes 3140C (dual, Java Card 3.1, GP 2.3.1) from 3140 (3.0.4, GP 2.2.1), 140C (contact only) and 3230 (dual, 3.1.0, GP 2.2.1). | Qualify 3140C for a second implementation if it meets the capacity and channel tests. A suffix changes the contract. |
| jNet Javelin OS | [Vendor platform](https://www.jnet-secure.com/javelin-os) advertises Java Card 3.2 and GP 2.3.1 on Infineon SLC platforms. [Licensing model](https://www.jnet-secure.com/) targets card manufacturers. | Separate [post-quantum evaluation](post-quantum.md). A platform licence provides neither a finished ID-1 card nor DESFire rights. |

## Production configuration to request

These are **acceptance requirements**. The complete configuration still requires an order code and measured evidence.

| Layer | Required configuration | Evidence to obtain |
| --- | --- | --- |
| Body and interfaces | ISO/IEC 7810 ID-1, 0.76 mm nominal, printable composite, contact ISO/IEC 7816 T=1, ISO/IEC 14443 Type A parts 1–4 (T=CL), ISO/IEC 7816-4 APDUs on both. Require privacy-preserving random RF ID in normal mode. | Production module and antenna drawing, inlay lot, ATR/ATS, RF conformance report, account for card printer and laminate. T=0 or Type B may be options only. |
| Controller and build | SmartMX3 P71D600, JCOP ID 2 SEMS, JCOP 4.5, contact-capable variant, 450 kB class. | Exact OS core, ROM, build, patch, configuration and options. Obtain a signed deviation list before considering an alternate build. |
| Java | Classic 3.0.5 API, compact CAP 2.2, GP 2.3.1 requested, issuer-controlled loader and security domains. | Matching export files, libraries, licence and bytecode verification evidence. [Oracle converter targets](https://docs.oracle.com/en/java/javacard/3.2/jctug/converting-exporting-java-class-files.html) permit a newer toolchain targeting 3.0.5. Freeze imports to the actual exports. |
| Management | SCP03 S16 with authenticated, encrypted commands and responses. Require evidence of the exact channel options and key sizes. No runtime downgrade. | Prove operator-controlled key substitution, app installation/deletion, key rotation and recovery on a sample. Legacy S8 does not qualify. |
| Crypto | On-card P-256 key-pair generation, private keys confined to the applet, ECDSA/SHA-256, ECDH, AES-128/256, AES-CMAC, approved random source, and all primitives of the selected secure channel. | Verify installed providers, key slots, transient use, concurrent object limits, interface access and physical throughput. A coprocessor alone does not supply a Java API. |
| Private RF presentation | Qualified [RFC 9180 Base, Appendix A.3](https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.3), DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-128-GCM. Require fresh ephemeral key generation on card, HMAC-SHA256, authenticated encryption and tag support. | Prove an approved implementation, library licence, RAM and RF timing on this exact OS. HPKE Base protects the response for the intended recipient. The application still authenticates reader authority and card evidence. No private production RF release without this proof. |
| Capacity | At least 256 KiB Java NVM after OS, mandatory libraries and all factory options including DESFire, before PassBook packages. At least 4 KiB simultaneously usable application transient memory. At least 1 KiB raw commit buffer and 512 B net representative changes. | Signed allocation report and fill tests with active cryptography, full record sets and upgrade staging. Require the larger amount wherever the [application map](java-card.md) needs it. |
| Combined option | Licensed DESFire EV3, target 16 KiB, allow 8 KiB for a separately sized deployment. No Classic mode. | Independently verified [RF routing, key rights and file layout](dual-card.md). Both memory budgets must hold simultaneously. |
| Factory load | Only approved packages, no demo or auto-selected NDEF, no payment, PIV or FIDO visibility by default. | Signed CAP inventory, AID assignments, security domain privileges and per-interface routing rules from [applet architecture](applet-architecture.md). |

GP 2.3.1 is a target for a specific deployed OS. The [published GP Card Specification 2.4](https://globalplatform.org/specs-library/card-specification/) removed SCP02. [Amendment D 1.2](https://globalplatform.org/specs-library/secure-channel-protocol-03-amendment-d-v1-2/) distinguishes legacy S8 and S16. “SCP03” by itself cannot settle support for S16 or the required response protections. Prefer a conforming newer implementation when it passes the same interoperability and lifecycle tests.

### Capacity evidence and its limits

[Proview](https://www.pro-view.com.tw/en/jcop4.5.html) reports 620 KB flash, 12.3 KB RAM and dedicated AES/DES plus Fame3 RSA/ECC hardware on N7122/P71D600. [MoTechno’s NXP.J3R452.DI](https://www.motechno.com/product/j3r452-di/) gives approximately 450 KB **before** optional MIFARE, applets and OS additions. These are different layers. Do not subtract them to infer an OS size, combine them or use either as guaranteed allocatable memory. The RFQ uses KiB (1,024 bytes) even when catalogs use kB or KB ambiguously.

Request the largest individual array, persistent free space, transient reset/deselect pools, object overhead, crypto scratch, garbage collection pauses and transaction log limits for the final load. [Oracle JCSystem](https://docs.oracle.com/en/java/javacard/3.2/jcapi/api_classic/javacard/framework/JCSystem.html) documents why available memory is an upper bound and the transaction buffer also holds metadata. Confirm what the target revision exposes. Measure allocation and modification of the actual object graph, including the next key and a replacement package, through contact and weak-field RF. Failure to fit rejects that load profile. Shrink optional offline grants or choose a larger build before issuing. Never overwrite live state to create upgrade space.

### Claims that need separate evidence

The [JCOP 4.5 P71 Security Target Lite, rev. 2.9](https://commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/NSCIB-CC-2300127-02-STLite.pdf) is useful for purchase acceptance.

- Pages 3–7 and 13 distinguish variant 1 (UART, T=CL, T1I2C, platform build ID `6D20B6197D635E7C`) from variant 2 (T=CL, T1SPI, `5314F0A7BAE6B138`). Specify variant 1 or its demonstrably equivalent, supported and evaluated successor for the full-size contact interface. Have the bureau check the complete identification tuple. These IDs identify an evaluation example, never an authentication factor.
- The target describes loading, security domains, delegated management, signed load files, SCP03, GP Amendment H upgrades and partial Amendment I. It identifies optional ECC, key generation and PIV secure messaging acceleration. It makes no security claim for MIFARE. Its references include both GP 2.3.0 and 2.3.1. Ask which configuration is delivered.
- [NIST CMVP 4679](https://csrc.nist.gov/projects/cryptographic-module-validation-program/Certificate/4679) covers N7122 A1 with specified IDs, IoT v7.2.22 and SEMS Lite v2.0.2.11 subject to its security policy. Loading our own CAP changes the configuration. Require a separate compliance determination for the finished product, including applets, management, personalization site and operational mode.

## Actual development stock

| Listing inspected | What it supports on paper | Purchasing decision |
| --- | --- | --- |
| [Dangerous Things J3R452 None](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=None) | Dual interface, developer control, Java Card 3.0.5, fixed four-byte non-unique ID, memory/FIDO2/OTP/NDEF preloads. | Sold out at review. Suitable for initial loading, conflict and routing experiments only. |
| [MIFARE Plus variant](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=MIFARE+Plus) | Optional Plus implementation. | Use the Java side for bench experiments. Neither a plain card control nor a DESFire test card. |
| [EV3C variant](https://dangerousthings.com/products/j3r452-jcop-4-5-smart-card?Emulation=EV3C) | Developer card with DESFire implementation and Classic mapping enabled. Product copy reports about 30,400 bytes free across the listing. | Prove both key authorities, size and routes. Do not silently “correct” the memory figure to 304,000 B. Even a removable preload needs rights and a recovery method. |
| [Futako J3R452SID](https://www.javacardsdk.com/product/j3r452smartcard/) | Lists INITIALIZED, T=1, SCP02, no MIFARE in standard order. Inquiry only, MOQ five. | Reject stock configuration for production. Obtain separate written SCP03 and MIFARE options. |
| [MoTechno J3R452.DI](https://www.motechno.com/product/j3r452-di/) | Dual, configurable GP, optional DESFire EV3 or Plus EV2. | Candidate for matched engineering samples. Specify the full order tuple, rights and price before selection. |
| [Hitools Access NXP.J3R452.DI](https://www.hitools-access.com/badge-combi-2-a-3-puces--5183/nxp-j3r452-di-124255.html) | Lists 3.0.5, GP 2.3, optional EV3, graduated prices through 500 units. | Ask for an unbundled Java-only sample and separate EV3 price. Confirm domain control, channel and build. |

An initialized sample with supplier-default development access is never production stock. Require a secure personalization bureau, invariant acceptance tests and an independently identified issuer key custodian before release. See [procurement](procurement.md) and [costs](costs.md).

## Nonprogrammable alternatives

| Tier | Reference silicon | Constraint |
| --- | --- | --- |
| Basic | [NTAG213/215/216](https://www.nxp.com/docs/en/data-sheet/NTAG213_215_216.pdf), Type 2, 144/504/888 bytes of user memory. | A fixed UID needs zero application bytes. Validate actual NDEF size separately. No proof of possession of a secret. |
| TrueTag | [NTAG 424 DNA, NT4H2421Gx](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf), Type 4, 416-byte file system including a 256-byte NDEF file. | Order genuine blanks compatible with the existing AES provisioning and originality checks. Other SUN-capable ICs must qualify independently. |
| DESFire | [EV3 short data sheet, Table 3](https://www.nxp.com/docs/en/data-sheet/MF3D_H_X3_SDS.pdf), 2/4/8/16 kB. Specify the 16 kB MF3D9300DA4/01 module, 17 pF MOA4 reference in a tuned ID-1 card. MF3D8300DA4/00 is the 8 kB fallback. | Antenna and module capacitance must match. Product family diagrams also show EV2 sizes. Do not order 32 kB as a stated EV3 option. Validate [file and key costs](desfire.md) on the delivered variant. |
| Alternative for asymmetric access | [NXP MIFARE DUOX](https://www.nxp.com/products/MIFARE-DUOX) offers ECC, key generation and certificate-based use cases alongside symmetric functions. | Evaluate for public-key validation without field SAM secrets when readers support it. Separate protocol and procurement profile. No assumption of Java Card extensibility, PIV or compatibility with every EV3 operation. |

The existing `src/worker/modules/nfc/systems/registry.ts` registers SUN and UID only. Its adjacent test explicitly treats DESFire as unregistered. A `desfire` result from `ios/PassBookScanner/TagProbe.swift` protects the Basic write path. Procurement acceptance for a DESFire credential requires authenticated application selection end to end.
