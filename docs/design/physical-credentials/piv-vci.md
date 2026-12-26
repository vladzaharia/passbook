# PIV over NFC and the Virtual Contact Interface

**Decision.** Qualify a dedicated dual-interface signing card before offering this function on a multi-application card. Require a working contact path. Enable NFC only for the exact card, personalization, reader, operating system and middleware combination that passes the fresh-signature test below. A vendor can meet a VCI requirement without enabling the signing key over that interface.

## What the standards actually permit

[FIPS 201-3 §4.2.2.4](https://pages.nist.gov/FIPS201/frontend/) requires the PIV digital signature private key to originate on the card and stay there. If present, it works on contact. The issuer **may** make its operations available on the virtual contact interface (VCI). Plain contactless operation is forbidden for that key. Explicit user action is required for every signature.

VCI is a **security condition on each protected command**, carried over contactless ISO-DEP. It requires PIV secure messaging, a Discovery Object declaring VCI, and verification of a pairing code unless the issuer explicitly waives pairing. Cardholder verification is a further check for the operation. A Bluetooth bond, a reader's secure element, a passcode on the phone and a GlobalPlatform management channel each solve different problems.

The production interoperability baseline is [SP 800-73-5 Part 1 §§2.2, 3.2.1, 3.3.2, 5 and Tables 1–5](https://csrc.nist.gov/pubs/sp/800/73/pt1/5/final), [Part 2 §§3–4, Appendices A.4 and A.6](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-73pt2-5.pdf), [Part 3 client API](https://csrc.nist.gov/pubs/sp/800/73/pt3/5/final) and [SP 800-78-5 Tables 1 and 8–10](https://nvlpubs.nist.gov/nistpubs/SpecialPublications/NIST.SP.800-78-5.pdf). The [revision 6 working drafts](https://pages.nist.gov/piv-standards/) are a separate [post-quantum evaluation](post-quantum.md).

| Object or operation | Bare RF | With VCI and required policy |
| --- | --- | --- |
| Discovery `7E`, CHUID, card-authentication certificate | Readable when present | Treat as linkable even if other identifiers rotate |
| Card authentication `9E` | Available without holder verification | Use the distinct card-authentication path. FIPS 201-3 §4.2.2.2 excludes the asymmetric key from VCI. |
| Secure messaging key `04` and signer material | Establish protected session | Separate from the user's signing certificate |
| PIV authentication, signature and key management certificates, including `5FC10A` | Denied | Read under VCI, subject to availability. Certificate access by itself proves no private key operation. |
| Cardholder face and fingerprint data | Denied | VCI plus PIN. PassBook will request neither. |
| Authentication `9A` or key management `9D` | Denied | Issuer-enabled, with PIN or permitted on-card biometric comparison (OCC) |
| Digital signature `9C` | Denied | Issuer-enabled, immediately preceded by fresh PIN Always or OCC Always verification |
| Change PIN | Denied | Requires the supported PIN profile and current PIN. Use the issuer application. |
| PUK retry reset, `PUT DATA`, `GENERATE ASYMMETRIC KEY PAIR` | Denied | Contact administration only in this profile, per Part 2 Table 2 |

The mobile user can sign with an already enrolled key. Standard PIV NFC cannot complete issuer key generation and certificate installation. A separate issuer management protocol would require its own authorization, evidence and certification review. Preserve a full-size contact reader for issuance, unblock and recovery.

## Negotiation and one signature

Target P-384 `9C` with SHA-384 and cipher suite CS7. Accept a separately qualified P-256/SHA-256 profile where relying software requires it. Never change algorithm during an attempt. CS2 (`27`) uses P-256 and AES-128. CS7 (`2E`) uses P-384 and AES-256. If `9C`, `9D` or a retired key-management key uses P-384, VCI requires CS7, including when the applet also has smaller keys.

1. A trusted signer obtains explicit signing intent, finalizes the document bytes and owns the RF session exclusively. Start from a known reset. Select PIV by AID `A000000308000010000100`. A right-truncated selection without `0100` is also defined. Check the returned full AID and algorithm template `AC`. Require exactly one supported secure messaging suite indicator. An OS selection of PIV says nothing about VCI.
2. Read Discovery `7E`. In the first byte of `5F2F`, mask `08` declares VCI and `04` waives pairing. Procure `48 00` for a PIV application PIN with required pairing and no Global PIN or OCC. Reject unexpected policy, absent objects, unsupported suites and inconsistent responses. Do not send a PIN as a discovery probe.
3. Use a maintained Part 2 §4 provider for the specified OPACITY-based exchange. `GENERAL AUTHENTICATE` uses the negotiated suite and key `04`. The host uses a fresh ephemeral key. Verify the card verifiable certificate (CVC), any intermediate CVC, the content-signing certificate path to a pinned issuer trust anchor, profile fields and the card's key confirmation. Check applicable validity and revocation policy **before** sending user secrets. A signer certificate read from the same card cannot establish trust on its own.
4. Keep the confirmation, encryption, command MAC and response MAC keys, separate chaining values and encryption counter within the provider. Wrap logical commands and responses before fragmentation per §4.2. Require authenticated response status (`99`) and checksum (`8E`), plus encrypted data (`87`) when applicable. A successful outer status alone is insufficient. On counter uncertainty, malformed chaining or authentication error, discard the session.
5. Submit `VERIFY` for reference `98` inside secure messaging. The issuer supplies a random eight-decimal-digit pairing code, encoded as eight ASCII bytes. It establishes the VCI condition and has no standard retry counter. Rate-limit locally, never guess, and stop on `6300` or malformed input. Issue the code separately. Allow encrypted, user-bound storage on a personal device only with consent. On a shared workstation keep it transient. Re-verify on each new session.
6. Read the signing certificate under VCI, match the intended key and validate its chain and usage. Finalize the [signed attributes and document preview](signing.md). If RF cannot be held through review, cache only the reviewed request and intended certificate fingerprint, then require another tap, fresh channel and certificate match.
7. After final approval submit protected `VERIFY` for the PIV application PIN (`80`), immediately followed by protected `GENERAL AUTHENTICATE` for `9C`. Forbid intervening certificate reads or polling APDUs. The standard PIN is 6–8 decimal digits, padded on the right with `FF` to eight bytes. Never cache, log or automatically repeat it. `63Cx` reports remaining retries. `6983` over RF can mean the contactless intermediate retry floor has been reached, even with contact retries left. End and direct the user to the trusted contact path.
8. Validate the protected response and verify the DER-encoded ECDSA signature against the exact request before release. Clear authorization, destroy transient keys and release/reset the reader. A new signature needs new approval and PIN. Removal and loss of field require fresh channel establishment. Selecting PIV again while already selected preserves security indicators under §3.1.1. It cannot stand in for a reset.

### Synthetic interoperability fixture

These are a Discovery Object and the **inner** P-256 signing data, before mandatory secure messaging on RF. The digest is a sequence of 32 synthetic octets for framing tests only. Part 2 Appendix A.4 defines signature generation. Appendix A.6 demonstrates VCI with **9A**, so that example alone cannot prove 9C support.

```text
Discovery
7E 12 4F 0B A0 00 00 03 08 00 00 10 00 01 00 5F 2F 02 48 00

INS=87 P1=11 P2=9C   data length 38 bytes
7C 24 82 00 81 20
00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F
10 11 12 13 14 15 16 17 18 19 1A 1B 1C 1D 1E 1F
Response data   7C <len> 82 <len> <DER SEQUENCE of INTEGER r, INTEGER s>
```

For the production profile `P1=14`, the SHA-384 digest is 48 bytes and the inner data starts `7C 34 82 00 81 30`. Use the provider's DER parser and require a mathematically valid signature. COSE needs fixed-width coordinates, CMS needs DER.

## Procurement evidence on 26 December 2026

The [NIST PIV application validation list](https://csrc.nist.gov/Projects/nist-personal-identity-verification-program/validation-lists/piv-card-application-validation-list) records specific tested configurations. Separate evidence is needed for the cryptographic module, issuer configuration, exact transaction and end-to-end user interface. No PassBook hardware test was performed.

| Exact candidate | What the evidence supports | Fresh 9C over NFC verdict |
| --- | --- | --- |
| IDEMIA ID-One PIV 243 on Cosmo X | [NPIVP 50](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/Details50PIVApp50.pdf) covers `9C`, secure messaging and both VCI modes. [CMVP 5024](https://csrc.nist.gov/projects/cryptographic-module-validation-program/certificate/5024) covers the identified NPIVP and CIV configurations. | **Preferred RFQ**. Require fresh signing proof in the ordered CIV profile. The test sheet lists capabilities separately. |
| Thales IDPrime PIV 4.1 FIDO2.1 on IDcore3230 | [NPIVP 54](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/cert-54-test-summary-npivp-thales-idprime-pivv4-1.pdf) tests VCI and `9C`. [4.0 report](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/Details52PIVApp.pdf) covers a different version. | **Alternative RFQ**. Page 2 lists some `9C=14` profiles alongside `04=27`. Request documented `04=2E` with `9C=14` per SP 800-78-5, FIDO licensing and issuer tools. |
| IDEMIA ID-One PIV 2.4.2 on Cosmo v8.2 | [NPIVP 46](https://csrc.nist.gov/CSRC/media/Projects/NIST-Personal-Identity-Verification-Program/images-media/Details46PIVApp.pdf) plus HID pairing support below | **Middleware reference**. Check availability, support term and present certification before any procurement. |
| ZTPass PIV Applet 2.0 FIDO2.1 on NXP P71D600 | [NPIVP 51](https://csrc.nist.gov/csrc/media/Projects/nist-personal-identity-verification-program/documents/Details51PIVApp.pdf) lists `9C` but reports no secure messaging test. | **Unproven**. No inference to VCI or a blank J3R452. |
| Cryptnox multi-application card | [CLI v1.3 profile restrictions](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html) put protected keys on contact. `ms-logon-nfc` opens PIN and `9A`. | **No** in the documented profiles for `9C`. NFC administration or Windows logon is insufficient. |
| Swissbit iShield Key 2 Pro MIFARE `PK2000IA0000E-2002-1BB-SBB` | [Data sheet](https://www.swissbit.com/data/iShield_Key2/Data_sheet_iShield-Key-2-Series.pdf) lists PIV over USB/NFC, FIDO2 and DESFire EV3. | **Unproven** for `9C` on NFC and VCI. This is a USB token. |
| YubiKey 5C NFC | [Vendor PIV support](https://developers.yubico.com/PIV/Introduction/YubiKey_and_PIV.html) includes signing over NFC. [5.7.x FIPS models](https://docs.yubico.com/hardware/yubikey/yk-tech-manual/yk5-fips-140-3.html) require SCP03 or SCP11 for NFC PIV operations. | **Vendor-supported private PIV path** on eligible configuration, subject to PIN and client support. No VCI claim. A useful [USD 58 retail comparator](https://www.yubico.com/us/product/yubikey-5-series/yubikey-5c-nfc/). |
| Blank Java Card, EV3C combination, [OpenFIPS201 v1.10.2](https://github.com/makinako/OpenFIPS201), or standalone DESFire | An open card needs an installed applet. This reference applet excludes VCI and OPACITY. DESFire alone has no PIV runtime. | **No qualifying VCI path as supplied**. Basic and TrueTags have none either. |

### Exact request to suppliers

Request **dual-interface Cosmo X FIPS hardware `09A4D1`, firmware `418424`, CIV FIPS `612432XX00`, ID-One PIV 243** as identified in [security policy Tables 2–3](https://csrc.nist.gov/CSRC/media/projects/cryptographic-module-validation-program/documents/security-policies/140sp5024.pdf). Require the vendor's mapping to orderable part number, underlying silicon and mask, operating system build, applet binary and personalization manifest. Resolve all `XX` digits. Do not purchase against this pattern alone. Request a priced Thales alternative against the same acceptance criteria.

Verify that the actual DER leaf and required fields fit `5FC10A`. Part 1 Table 8 gives a 1,857-byte container minimum. Specify additional capacity for the issuing profile when needed. Require evidence for on-card, non-exportable `9C` P-384, CS7, issuer-provisioned CVC chain, mandatory pairing and PIN Always, retry limits, contact CMS and per-card administration, enrollment, certificate renewal, revocation and support lifecycle. Obtain Windows, macOS, Linux and mobile client licenses, distribution terms, qualified readers, logs of the tests below and written rights over issuer keys. Confirm export, personalization, volume and support costs by quote.

[IDEMIA's family sheet](https://na.idemia.com/wp-content/uploads/2025/08/ID-One-PIV_TechSpecs_2025-08.pdf) advertises optional DESFire for CIV. Require written evidence of generation, memory partition, AID routing, management and key ownership, signed CAP installation rights and continued applicability of certifications with every additional applet. Assume none. Part 1 Table 2 footnote 8 precludes sharing the on-card-generated signing key between two chips splitting PIV contact and RF. Both PIV interfaces must reach the same secure controller. A physically separate DESFire component does not solve that requirement.

## Client paths

| Host or transport | What to use | Qualification boundary |
| --- | --- | --- |
| Windows | [Inbox PIV minidriver](https://learn.microsoft.com/en-us/windows-hardware/drivers/smartcard/windows-inbox-smart-card-minidriver), CNG/KSP or approved vendor middleware. [ActivClient 9.7](https://docs.hidglobal.com/hid-activclient-v9.7/hid-activclient/end-user/ac-console/enabling-contactless.htm) names ID-One 8.1/2.4.1 and 8.2/2.4.2 for pairing. | Windows auto-selection can occur before user code runs. Isolate the signing reader and acquire exclusive access. A recognized card does not establish VCI support. |
| Linux | PC/SC with [ActivClient for Linux 9.9](https://docs.hidglobal.com/activclient-for-linux-v9.9/ac-linux/end-user/ac-console/enabling-contactless.htm) for its listed pairings or OpenSC via PKCS#11 | [OpenSC's PIV driver](https://github.com/OpenSC/OpenSC/blob/master/src/libopensc/card-piv.c) has build-dependent VCI support. Test a pinned release with secure messaging, EC and required crypto library support, pairing and issuer trust. |
| macOS | [CryptoTokenKit](https://developer.apple.com/documentation/cryptotokenkit) or isolated PC/SC signer using a qualified VCI library | [Apple's native PIV support](https://support.apple.com/en-qa/guide/deployment/depd0b888248/web) includes macOS 10.15+, iOS 16.1+ and iPadOS 16+ with appropriate CCID accessories. This does not establish built-in VCI. Avoid simultaneous middleware access. |
| iPhone | Dedicated foreground `NFCTagReaderSession` with ISO 14443 polling and declared PIV AID. Verify initial AID and use [NFCISO7816Tag](https://developer.apple.com/documentation/corenfc/nfciso7816tag) through a licensed PIV provider. | Qualify ISO command chaining, CVC validation and whole-session duration. On invalidation discard state. No ambient PIV AID in the scanner target. |
| Android | Dedicated foreground reader mode, suppress NDEF probing, connect [IsoDep](https://developer.android.com/reference/android/nfc/tech/IsoDep) on a worker thread, bound lengths/timeouts and close on pause. | Native VCI provider over ISO-DEP. No WebView PIN or reader-command bridge. |
| ACR1555U | [ACS Rev 2 reference manual v2.02](https://www.acs.com.hk/download-manual/14203/REF-ACR1555U-2.02-EN.pdf) covers ISO 14443-4 exchange. Identify our hardware revision and obtain its matching manual before qualifying USB PC/SC PICC mode. | Host provides PIV, VCI and trusted prompts. Verify response chaining, reset and cancellation. Independently qualify bonded BLE with an authenticated, licensed transport. No full-size contact slot or assumed secure PIN entry. |

## Evidence before accepting any batch

The [NIST Special Database 33 v2 set](https://www.nist.gov/srd/nist-special-database-33) lists **USD 800** for 16 test cards. [NISTIR 8347 Appendix C Table 2](https://nvlpubs.nist.gov/nistpubs/ir/2021/NIST.IR.8347.pdf) gives useful controls. Card 4 pairs P-256 `9C` with CS2, card 5 pairs P-384 `9C` with CS7, card 8 has secure messaging without VCI and card 6 lacks `9C`. These are earlier-profile laboratory fixtures. Use isolated test trust stores and record current certificate status separately.

For each lot, firmware, host build and transport require redacted evidence of all of the following.

- Read-only discovery, exact profile match and correct channel verification. Wrong issuer, wrong pairing, missing VCI and secure-messaging-only fixtures must stop before PIN submission.
- From a cold RF activation, with no contact reader and no cached signing session, have the relying party supply a previously unseen synthetic document. Verify the resulting signature independently with the **enrolled `9C` certificate**. Record algorithm, transport, command classes and outcomes only. Show that changing one document byte invalidates verification.
- A second signature without fresh verification must fail. A new approved request with fresh PIN succeeds. Test removal immediately before and after signing, incorrect PIN and contactless retry floor on disposable fixtures. A lost response must never auto-sign again.
- Compare contact and RF public key fingerprints privately, exercise renewal and removal, and repeat with DESFire and FIDO enabled if ordered. An ordinary pass transaction must never select PIV or request its objects. Separately measure public RF linkability. If the privacy policy rules it out, supply the signer separately or disable the PIV RF interface.
