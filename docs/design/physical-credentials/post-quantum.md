# Hardware-backed post-quantum signing

**Research only, 26 December 2026 UTC.** Post-quantum signing has no budget or release dependency. The [separate classical signer](signing.md) is also optional. The [hardware hold](hardware-hold.md) includes any PassBook card applet for post-quantum signatures.

**Evidence gap.** No reviewed offer combines a confirmed in-stock US device, identifiable firmware, publicly usable middleware and evidence for the complete holder-authorized signature. If those conditions hold and a relying party needs this capability, an independent study could evaluate ML-DSA-65 on a separate secure controller over a wired interface first, then NFC. ML-DSA-65 has a smaller signature than ML-DSA-87 and matches one parameter set in the draft PIV profile. The relying party or issuing policy may require ML-DSA-87 instead.

**What is demonstrated.** Different products document on-card key generation, on-card signing, certified hybrid signing and NFC demonstrations. No public ordering evidence reviewed establishes **one configuration** with PassBook-controlled CAP installation, DESFire EV3, PIV, VCI, a fresh contactless `9C` document signature, FIDO2 and ML-DSA. A production commitment needs evidence for the intersection. The comparison assumes separate stock, certificates, drivers and revocation. No PassBook hardware measurements were performed.

## Final standards and sizes

[FIPS 204](https://csrc.nist.gov/pubs/fips/204/final) specifies ML-DSA. Require the final algorithm and named parameter set. Earlier Dilithium results cannot establish compatibility. The lengths below are bytes. The last column is calculated by decoding the example PEM certificates in [RFC 9881 Appendices B and C.3](https://www.rfc-editor.org/rfc/rfc9881.html#appendix-B). Those self-signed examples illustrate encoding overhead. Actual certificate sizes depend on issuer signature algorithm, names and extensions.

| Profile | Public key | Expanded private key | Signature | Example DER certificate |
| --- | ---: | ---: | ---: | ---: |
| ML-DSA-44 | 1,312 | 2,560 | 2,420 | 3,992 |
| ML-DSA-65 | 1,952 | 4,032 | 3,309 | 5,521 |
| ML-DSA-87 | 2,592 | 4,896 | 4,627 | 7,479 |

A provider can keep a 32-byte seed internally. It is private key material. Never permit its export, import from a wallet, derivation across applications, cloud backup or reuse on a replacement. Expanded storage and peak signing RAM require separate measurements.

[ML-KEM, FIPS 203](https://csrc.nist.gov/pubs/fips/203/final) establishes a shared secret for a suitable protocol. It cannot sign an approval. [SLH-DSA, FIPS 205 Table 2](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.205.pdf) offers hash-based signatures with sizes from 7,856 to 49,856 bytes. Reconsider for a relying party that requires it. Its transport cost and lack of a demonstrated PIV path here make it a poor default for phone signing.

### Format contract

| Final specification | PassBook rule |
| --- | --- |
| [RFC 9881, X.509](https://www.rfc-editor.org/rfc/rfc9881.html) | Use the named OIDs `2.16.840.1.101.3.4.3.17`, `.18`, `.19` for 44, 65 and 87 respectively, with absent parameters. Verify the issuer and subject algorithms separately. |
| [RFC 9882, CMS §§2–4](https://www.rfc-editor.org/rfc/rfc9882.html) | Use pure ML-DSA with empty context. For this profile hash the content with SHA-512 for the signed `message-digest` attribute. Sign the **complete DER signed attributes** under CMS rules. A generic digest-signing API is insufficient. |
| [RFC 9964, JOSE and COSE](https://www.rfc-editor.org/rfc/rfc9964.html) | For a separately negotiated COSE service use the precise COSE `Sig_structure`, protected algorithm `-48`, `-49` or `-50` respectively, and empty ML-DSA context. Use CMS for the initial document service. |
| [RFC 10073, composite ML-DSA](https://www.rfc-editor.org/rfc/rfc10073.html) and [RFC 10082, composite CMS](https://www.rfc-editor.org/rfc/rfc10082.html) | These November 2026 Standards Track profiles define specific combinations and encodings. Adopt when both provider and verifier support the same profile, hardware origin and certificate lifecycle. A vendor's hybrid byte stream needs separate conformance evidence. |

**Conditional migration.** The first interoperable target would use two independent credentials and independently verifiable detached CMS signatures over the same immutable approval manifest. A new manifest version adds the required algorithm set, signer certificate fingerprints and policy version to the [approval fields](signing.md). For a PDF, first finish the ordinary PAdES revision, then reference its exact bytes by digest, length and revision in the manifest. Show the final content and both requested proofs. Obtain explicit authorization for each key operation, including an additional `9C` use if the classical key signs the manifest. The detached evidence does not upgrade the embedded PDF signature profile. Preserve and verify the named revision if archival data is later appended.

The verifier requires both results, the same approved payload and the expected signer bindings, even if one result is missing from the submitted package. Verify both certificate paths, times and status independently. Store child evidence under the parent `signing_requests` record and issue one `signature_receipts` result only after all checks. Bind idempotency to request, proof role and algorithm. The PDF and manifest have separate roles even if both use `9C`. A failed or expired half leaves the operation pending or rejected. No implicit classical-only retry. A legacy PDF viewer may validate the embedded signature alone. Only a policy-aware verifier can enforce the two-proof requirement.

## PIV and middleware status

The current [SP 800-78-5](https://csrc.nist.gov/pubs/sp/800/78/5/final) and [SP 800-73-5](piv-vci.md) profile uses classical signature keys. [NIST's publication list](https://csrc.nist.gov/Projects/piv/publications) dates the revision 6 drafts to 12 June 2026. Treat the working texts below as changeable evaluation targets. Freeze a dated copy and compare revisions before every procurement decision.

- [Draft Part 1 Tables 5–8](https://pages.nist.gov/piv-standards/sp800-73pt1/) assigns `96` to PQ PIV authentication, `97` to the digital signature, `98` to key management and `99` to card authentication. The PQ signature certificate is `5FC125` with 9,216 bytes minimum capacity. For `97` require fresh PIN Always or OCC Always and VCI on RF. Test `9C` and `97` independently.
- [Draft Part 2 §3 and Appendix A.4.3](https://pages.nist.gov/piv-standards/sp800-73pt2/) uses algorithm `18` for ML-DSA-65 and `19` for ML-DSA-87. It proposes hedged pure signing with an external 64-byte message representative μ. Derive it inside an approved provider from the public key, context and exact signed input. This interface differs from HashML-DSA and from passing a file digest. Do not expose it to a web caller.
- [Draft SP 800-78-6](https://pages.nist.gov/piv-standards/sp800-78/) addresses separate PKIs and transition. A qualified PQ signing key alone says nothing about the algorithms protecting the CA chain, timestamps, revocation, card administration, device attestation, VCI, boot, recovery or software updates. Inventory and migrate each dependency on its own schedule.

Illustrative **logical** draft framing for `97`, before required RF protection, derived from Appendix A.4.3. Status words are outside the lengths. The example in that appendix for short ML-DSA-65 responses uses `96`. A supplier must demonstrate the signing key separately.

```text
GENERAL AUTHENTICATE   INS 87   P1 18   P2 97
Data                   7C 44 82 00 81 40 <64-byte external μ>
Response               7C 82 0C F1 82 82 0C ED <3309-byte signature>
Total response data    3317 bytes
```

At 256 response bytes per exchange, this would take the initial response plus 12 GET RESPONSE exchanges, ending with 245 bytes. Respect actual `61xx` status, transport limits, secure messaging and profile-specific sequencing. An extended response is usable only when supported end to end. Bound assembled data by the negotiated parameter set and reject any missing, extra or reordered fragment.

[Oracle's Java Card 3.2 APIs](https://docs.oracle.com/en/java/javacard/3.2/jcapi/api_classic/javacardx/security/pqc/package-summary.html) are **preview features**. The [26.1 simulator](https://blogs.oracle.com/java/post-quantum-cryptography-on-java-card-apis-designed-for-secure-elements) can exercise key generation and [Signature variants](https://docs.oracle.com/en/java/javacard/3.2/jcapi/api_classic/javacard/security/Signature.html) for pure, external μ and seed expansion. The API includes key export interfaces. Require provider and applet enforcement of non-exportability plus evidence of the installed API, supported mechanisms and available resources on the ordered image.

For desktop integration require [PKCS#11 3.2 §6.67](https://docs.oasis-open.org/pkcs11/pkcs11-spec/v3.2/os/pkcs11-spec-v3.2-os.html) mechanisms `CKM_ML_DSA_KEY_PAIR_GEN` and `CKM_ML_DSA` or a documented equivalent. A Windows KSP, CryptoTokenKit identity, PIV middleware or PDF verifier must demonstrate its own support. Use an independent implementation such as [OpenSSL 3.5 ML-DSA](https://docs.openssl.org/3.5/man7/EVP_SIGNATURE-ML-DSA/) for signature verification and a separately qualified CMS/path validator. Never substitute software key generation to satisfy an unsupported device request.

## Public hardware and software

**Closest documented interface.** [CanoKey](https://docs.canokeys.org/) identifies its [Canary USB-C/NFC token](https://canokeys.org/) as the current product. Its [PIV applet](https://docs.canokeys.org/development/protocols/piv/) specifies ML-DSA-65 from firmware **3.1.0**, algorithm ID `E2`. This is a private extension. The draft NIST `18` algorithm and `97` slot cannot be assumed. No public order page was verified that identifies the 3.1.0 build, price, inventory and US shipping. Do not substitute previous firmware or an unsecured developer board.

The [CanoKey PKCS#11 3.2 guide](https://docs.canokeys.org/userguide/piv/pkcs11/) distinguishes generation, import, on-card signing and host verification. The [public provider source](https://github.com/canokeys/canokey-pkcs11/tree/6db3a93f914009d5fa2bcf38d07315c7f142bf32) describes empty-context ML-DSA-65. No top-level license granting distribution rights was identified in that snapshot. Require explicit public terms for the selected build before integrating it.

A qualifying USB test would exclude seed import, witness on-token generation and verify the effective PIN Always policy for each private operation. [Touch is not enforced on NFC](https://docs.canokeys.org/userguide/piv/crypto-operations/). No VCI, protected RF PIN path or compatible PDF viewer is presumed. The 5,521-byte example leaves 623 bytes for additional fields and wrapping in a 6,144-byte certificate object. That capacity falls short of the draft PIV minimum.

**Closest priced retail token.** [FEITIAN ePass2003 PKI Token with PQC Support](https://www.ftsafe.com/store/product/epass2003-pqc-support/), USB-C K40, lists all three ML-DSA variants. On 26 December 2026 UTC its storefront variant showed **USD 99, out of stock**, with backorders disabled. [Dataway Security](https://www.datawaysecurity.com/pki/152-feitian-epass2003-pqc.html) listed `FT-ePass2003-K40` at **EUR 93**, in stock for EU delivery, with other destinations requiring contact. [FEITIAN US](https://ftsafe.us/pages/post-quantum-cryptography) also routes availability through sales. Its [standard token specifications](https://www.ftsafe.com/Products/PKI/Standard/Specification) document PKCS#11 and desktop drivers for the family. No publicly downloadable PQ-specific provider and exact firmware pairing was established for the K40. Verify non-exportable on-token generation, signing mechanisms, policy and device evidence before selecting. No NFC support claimed.

The two devices answer different procurement questions. Neither justifies adding a post-quantum token to startup cost. Software fixtures based on the public standards and libraries above could check formats independently. They cannot qualify hardware key custody.

## Conditional hardware comparisons

The following products, restricted kits and demonstrations inform future qualification. None is a dependency of the public configuration. Keep commercial terms, personalization and certification outside the committed budget.

| Platform | Evidence and availability | Decision |
| --- | --- | --- |
| NXP P71D600 with ZTPass | [GSA detailed experiment](https://www.idmanagement.gov/experiments/gsa-pqc-experiment/) reports beta firmware, Dilithium 2/3/5 document signing and verification in Unifyia, with authentication untested. Its 2 to 4 minute timings cover issuance. [Phase 2](https://www.idmanagement.gov/pqc/) concerns PKI migration. | Research evidence only. Require final ML-DSA vectors, key origin, RF path and production firmware. Do not infer support on J3R452, EV3C, [JCOP 4.5](https://www.nxp.com/company/about-nxp/smarter-world-blog/BL-SWISSBIT-NXP-REIMAGINE-AUTHENTICATION) or [JCOP ID 2](https://www.nxp.com/products/JCOP-ID-2). |
| Infineon TEGRION [SLC27GDA584Q1](https://www.infineon.com/part/SLC27GDA584Q1) | Controller with 584 KB user NVM, 32 KB RAM, PQ coprocessor, ML-DSA and ML-KEM, ISO 7816 and ISO 14443 A/B. [SLC27 sample and volume announcement](https://www.infineon.com/technology-news/2025/INFCSS202510-004). | Silicon comparison only. Usable resources after the OS and applets remain unknown. A controller or its crypto library cannot establish finished-card compliance. |
| [jNet Javelin OS-PQC evaluation kit](https://www.jnet-secure.com/evaluation-kit) | Qualified partners can request three SLC27 cards, Eclipse activation card, Windows and PKCS#11 enablement, Android and iOS NFC/CCID support. [OS](https://www.jnet-secure.com/pqc-platform) advertises all three ML-DSA sets, with FIPS 140-3 lab work planned from Q1 2027. | **Partner-only evaluation.** Confirm exact SLC27 part, [Java Card and GP build](https://www.jnet-secure.com/javelin-os), commercial CAP rights and the delivered [PIV/FIDO versions](https://www.jnet-secure.com/applets). Treat VCI and draft `97` availability as unproven. |
| Thales Quantum IAS v1.0.0.A with MOC Server v3.1.1 on MultiApp V5.2 Premium PQC | [ANSSI-CC-2026/03](https://messervices.cyber.gouv.fr/visas/ANSSI-CC-2026-03-rapport.pdf) and [security target §§1 and 6](https://www.commoncriteriaportal.org/nfs/ccpfiles/files/epfiles/ANSSI-CC-2026-03-cible.pdf) describe contact and contactless operation, generation and import, and RSA or ECDSA plus ML-DSA-65. Standalone ML-DSA is outside the evaluated scope. | **Production comparison for a licensed hybrid signer.** Require generation-only policy, actual RF signing, authorization, encoding, independent verification and distribution terms. No PIV inference. |
| [Cryptnox lab cards](https://cryptnox.com/post-quantum-cryptography-smart-card/) | Demo on request. Reports NFC ML-DSA-44 key generation and hybrid 44/65 signing. Reports 87 verification. The six published Sepolia operations used contact. | RF feasibility reference. Its wallet key model cannot establish an independently generated, non-recoverable personal certificate key. No claim for the retail PIV card. |
| [Yubico PQC public beta](https://www.yubico.com/pqc-beta-program/) and [TOPPAN PQC CARD Dual](https://www.holdings.toppan.com/ja/news/2026/08/newsrelease260803_1.html) | Yubico describes ML-DSA passkeys and PIV credentials in an [evaluation-only beta](https://www.yubico.com/pqc/). TOPPAN announced dual-interface Java Card development targeting FY2027. | Neither qualifies as the retail signer. No upgrade inference for a 5C NFC, including v5.8. Dual interface alone does not imply DESFire. |

## Capacity and performance gates

**Planning calculation.** A dedicated ML-DSA-65 credential with expanded key, separate public key, 9,216-byte certificate container and 512 bytes of local metadata needs 15,712 bytes before implementation overhead. Reserving space for two generations takes 31,424 bytes. This is a sizing scenario for a provider that supports staging. For single-slot PIV renew by replacement. If all seven additional draft PQ containers are provided, their minima alone total 50,079 bytes, including the signature container. Count keys, OS, applet, transactions and update reserve separately.

A buffered design with 3,317 bytes of signed response, two 256-byte transport buffers, 64-byte μ and 1,024 bytes of session state budgets 4,917 bytes of RAM **plus** VM, stack, secure messaging and cryptographic workspace. Streaming changes that allocation. Obtain measured peaks, power requirements, persistent scratch writes and endurance for the exact build. The vendor's available working RAM is implementation-specific.

| Profile | Signature TLV chunks at 240 / 1,024 B | Example DER chunks at 240 / 1,024 B | Lower bound at 106 / 424 kbit/s |
| --- | ---: | ---: | ---: |
| 44 | 11 / 3 | 17 / 4 | 484 / 121 ms |
| 65 | 14 / 4 | 24 / 6 | 666 / 167 ms |
| 87 | 20 / 5 | 32 / 8 | 914 / 228 ms |

Chunk estimates assume eight bytes around a signature and the stated usable payload **after** wrapping. They count logical reads, excluding selection, authentication and signing commands. The 44 row is a sizing comparison outside the draft PIV profile. Wire times use just certificate and raw signature bits, rounded to the nearest millisecond. RF framing, negotiation, waiting time extensions, power, provider computation and client validation add latency.

[Cryptnox's 15 December 2026 vendor timings](https://cryptnox.com/post-quantum-cryptography-smart-card/) report about 4 KB working memory for their implementation, 0.59 s for ML-DSA-44 key generation and 0.32 s to read a 2,420-byte signature. Across 200 hybrid signatures per type on a desktop NFC reader, the reported mean and median were 1.6 and 1.3 s for 44, and 2.3 and 1.8 s for 65. These are device-specific feasibility data. They do not include the proposed document, PIN, VCI and trust workflow.

**Target for a future evaluation.** For ML-DSA-65 require p95 ≤5 s and p99 ≤10 s from successful holder verification to verified result with a warm certificate, excluding user time. Measure cold certificate discovery, key generation, sustained power and wired fallback separately. Test USB tokens or contact cards first. Qualify RF-capable hardware separately on ACR1555U, iOS Core NFC and Android IsoDep under the [dedicated signer policy](piv-vci.md). Exercise short and extended response limits, weak coupling, different orientations, removal at every chunk, timeout, phone backgrounding and device restart. Reject partial output, reset uncertain channels and obtain fresh consent before repeating an uncertain signature.

## Evidence a separate signing program would need

1. Pin hardware, firmware, applet hash, provider API, parameter set, authorization method and issuance profile. Require a current evaluation report covering the actual operation and lifecycle. Obtain separate evidence for issuer control and applet coexistence.
2. Require fresh on-device key generation with approved entropy, non-exportability, witnessed or attested public-key origin, per-signature verification and no shared wallet seed. Exercise renewal and loss under separate test trust anchors.
3. Verify final-standard fixtures and real card outputs with two implementations, including external μ interoperability, exact lengths, malformed encodings, wrong audience, stale certificates and a missing required signature. Preserve policy and algorithm versions with each receipt.
4. Permit offline signing only under the [same evidence and release rules](signing.md) for every required signer. A queued half is never success. A lost card triggers independent certificate revocation, request cancellation and new issuance. Retain public validation evidence for earlier artifacts.
5. Combine form factors only when one orderable configuration passes all of these tests plus ordinary scan privacy, DESFire routing, installation, failure isolation and post-update qualification. For broadly discoverable PIV objects the separate signer remains preferable even if integration becomes technically possible.
