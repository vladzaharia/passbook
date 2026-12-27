# Physical credential profiles

A profile describes evidence a reader can collect. It does not decide whom to admit. The first two rows describe today's tag systems. The last three are [comparison research on hold](hardware-hold.md). Prices and orderability are separated in [costs](costs.md).

| Profile | Evidence after successful read | Local decision ceiling without a network | Preferred use |
| --- | --- | --- | --- |
| Basic | Identifier. A matching written link adds consistency only. | Assisted list match or [signed, low-risk terms](offline-tags.md) under a current policy | Library lookup, low-risk check-in, assisted loan |
| TrueTag | NTAG 424 DNA SDM with authenticated tag data and accepted counter at the verifier | Existing raw-tag path stops. Shared stock requires central verification. Only dedicated stock with a separate fenced counter authority could use a local verifier. | Online membership, staffed ticket gates |
| Java Card | Proof from a non-exportable audience key bound to the transaction, plus issuer grant when needed | Offline public verification, bounded mutable rights with an approved applet | Multi-issuer membership, tickets and private identity claims |
| DESFire EV3 | Application-specific AES authentication and protected file response | Local SAM or equivalent approved verifier, with protected state when authorized | Doors, lockers, transport and high-throughput gates |
| Dual | Exactly one of the previous two secure environments per action | Selected environment's ceiling | One carrier where existing infrastructure needs native DESFire |

A digest in the database, an NFC technology name, an NFC Data Exchange Format (NDEF) record, and successful application selection are all insufficient for live authentication. A successful tag proof alone says nothing about consent to purchase.

## Basic today

`src/shared/contracts/nfc-tag-read.ts` accepts hexadecimal UIDs of 4, 7, 8 or 10 bytes. Technology hints are A, B, ISO-DEP, V, F and unknown. Eight bytes covers ISO 15693 and FeliCa IDm. ISO 15693 is canonical MSB first with leading E0. `canonicalTagUid` converts a known LSB-first source. `src/worker/modules/nfc/tag-ref.ts:readableUid` rejects reader-declared random identifiers and four-byte 08-prefixed values. `normalizeTagId` handles configured decimal and reversed wedge forms. Preserve leading zeroes. A four-byte non-unique ID can collide. See [NXP AN10927 §§2–3](https://www.nxp.com/docs/en/application-note/AN10927.pdf).

The UID-only binding needs zero user bytes. `tagRef` uses the `nfc-tag-ref-v1` derived HMAC key over the organization, mode and lowercase hex. Only a four-character digest hint is shown. Compute this scoped reference at first enrollment. Check the binding generation on every use. Scoped database references cannot hide a fixed radio UID from two observers.

On main, `src/shared/contracts/reader-allow-write.ts:TYPE2_CHIPS` lists NTAG213/215/216, MF0UL11, MF0UL21 and MF0ULC command layouts. [NXP NTAG21x specifications](https://www.nxp.com/products/NTAG213_215_216) give 144/504/888 user bytes respectively for the three NTAGs. `nfc/tag-writes.ts:tierOf` takes a UID-only link path for Classic, routes a recognized 424 or SUN to programming, and allows writable Type 2, 4 and 5 links subject to capacity. A contract accepting a Type 3 identifier does not imply a supported Type 3 write. An untested reader/firmware pair remains unqualified.

`startWrite` creates a 120-second hold. `tag-write-ref.ts:writeRef` produces a scoped 22-character reference for `https://passbook.mobile/t/{ref}`. The short URI costs 45 bytes plus tag framing. `tag-write-commit.ts:completeWrite` verifies the tag and link read-back and lock plan before assignment. `tag-write-match.ts:assertLinkMatches` rejects a known local link on another UID. `scan/resolve-tag.ts:readOf` may interpret NDEF on an unknown UID as a pass code. A write password on supported Type 2 chips or an irreversible write lock controls rewriting only.

**Production rule.** Offer Basic only when an issuer explicitly accepts copy and collision risk. Staff can compare an authorized photo, a printed ticket or an independent signed-in confirmation. No unassisted secure doors, privileged staff sign-in, monetary debit, key recovery or claim of personhood. If a specific secure record or application was identified, a failed read is terminal for that encounter. A newly issued Java or DESFire card must never also acquire a Basic registration as a convenience fallback.

## TrueTags today

The registry is `src/worker/modules/nfc/systems/registry.ts:TAG_SYSTEMS`, ordered `sun` then `uid`. `0128_nfc_tag_systems.sql` creates a fixed systems table plus organization tag types. `0129_nfc_tag_sun.sql` enables SUN and adds keysets, versions and per-tag state. The current programmer explicitly recognizes NTAG 424 DNA using `ntag424/apdu.ts:isNtag424` (vendor 04, type 04, subtype 02 or 08 and storage 11). A matching shape must also pass `program.ts:genuineUid`. This is no blanket claim for TagTamper, DESFire SDM or every chip that emits an NDEF URL.

[NXP NT4H2421Gx §§2, 8–10](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) describes the Type 4A device, 416 user bytes split 32/256/128 into capability, NDEF and protected files, seven-byte UID, optional random ID and five AES-128 keys. [AN12196 §§3–4](https://www.nxp.com/docs/en/application-note/AN12196.pdf) distinguishes Secure Dynamic Messaging (SDM) for Secure Unique NFC (SUN) reads from the authenticated session used for programming.

| Step | Repository implementation | Boundary |
| --- | --- | --- |
| Prepare | `program.ts:startProgram` uses GetVersion, UID agreement, NXP originality signature, purpose, authority and keyset gates. `program-auth.ts:authProgram` and `ntag424/ev2.ts` handle authentication. | Originality at provisioning is distinct from freshness at a gate. Do not authorize a user by a chip report. |
| Protect | `program-keys.ts:newKeys` shares K1 within the keyset version for meta-read. K0, K2, K3 and K4 are random per new tag. `program-seal.ts` protects session state. `keyset-seal.ts` protects version and individual key material. | K0 manages configuration. K2 authenticates file reads. An installed tag and its file key are scoped to this issuer's keyset. |
| Write | `ntag424/sdm-layout.ts:sunTemplate` creates NLEN and one URI, `D1 01 LL 55 04` plus ASCII host and path. `program-script.ts:scriptBatch` writes file 02 (ISO E104 under `D2760000850101`), sets SDM offsets/permissions, changes applicable 1–4 keys and K0 last. | `file-settings.ts:sdmFileSettings` uses freely readable NDEF, protected changes, ASCII UID/counter mirroring in encrypted PICCData and equal MAC input/output offsets. A plain read is expected. |
| Prove | `program-commit.ts:resultProgram` checks the read-back host, slug, SUN proof and UID. On main only the rekey branch calls `program-prove.ts:askProve` and `verifyProof` for fresh proof under the new K0. A blank can commit without this extra proof. | A successful final command status alone is insufficient. `0210` holds unresolved programs. Main adds rekey and device job paths. Resume the stored intention on the same tag. |
| Present | A URI `https://{allowed-host}/t/{slug}?p={32 hex}&m={16 hex}` is recognized by `sun-url.ts:parseSunUrl` and `systems/sun.ts:sunTapOf`. The stored slug is eight lowercase alphanumerics under `0129`. | The URL carries encrypted PICCData and an 8-byte SDMMAC. Never log or follow it to verify. The parser alone is no authenticator. |
| Authenticate | `systems/sun.ts:verifySunTap` loads the scoped active/retiring key material. `sun.ts:verifySun` checks the decrypted C7 layout, seven-byte UID, three-byte little-endian counter and SDM MAC. File keys can be shared, diversified or looked up per tag. | Reported fixed UID is cross-checked. The identity comes from authenticated data. A stored fixed-ID expectation persists (`0510`). Keyset and mode must agree. |
| Consume | `sunStale` rejects lower key versions and counters at or below the accepted high-water mark. A jump over 1,000 is logged. `repo-sun.ts` places the condition and update inside the scan claim. | Inspection is non-consuming. A narrowly qualified same-actor heads-up can be followed once within five minutes while the recorded counter still matches. A mismatch may burn the proved read. |

A fresh high-water mark means newer than a prior accepted read in that authority. SUN does not challenge the reader, sign an amount, prove who carried the tag, establish distance or synchronize disjoint databases. Unpresented reads advance a tag. Monitor the finite 24-bit range and schedule replacement before exhaustion. A new key version is no permission to reset the server high-water mark silently.

Today `nfc/program-recover.ts` sets a 60-second hold, six authentication attempts and three open programs per scoped count. Main's `tag-job-start.ts:startJobTag` uses job-owned targets for writes/spares and links prepared secure tags. `startRekeyJob` distinguishes keying from rekey.

**Additional checks for proposed shared stock.** At the [controlled station](enrollment.md) require the new K0 proof on first keying too. Check actual access rights and SDM settings against the issuer manifest. `program-script.ts:scriptBatch` writes file 02 and changes its settings. It does not update the file 01 capability container. [NXP §§8.2.3.2–3](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf#page=10) describe a factory container advertising free NDEF writes. Reflect the commissioned write restriction in that container and verify both the advertised and enforced restrictions. Read the dynamic image outside the authenticated programming session. Require the expected URL layout, observed fixed UID and matching SUN proof. Quarantine a mismatch before activation.

## Signed records are a separate feature

The [offline tag specification](offline-tags.md) defines one public record, **compact v1**, with a roster-backed or catalog-only policy. A signed list can also work without a tag write. The [card diagrams](card-layers.md) show the physical limits. None of these static records proves possession of a unique original.

The v1 payload has a 17-byte header, one to eight seven-byte entries and a 64-byte signature. A scoped record occupies 88–137 bytes before framing. Verify it against the intended issuer, mode, technology, observed UID and authorized key. Readers decode base64url transport before testing fit. [The source audit](existing-system.md) separates current implementation from this release.

## Issuance rules

- Issue into `nfc_tags` with scoped bindings, keysets and counters. There is one active binding per tag row. `0128` limits active pass bindings to four per pass, active user bindings to four per user per organization and mode, with type-specific limits of one to four. `nfc/tags.ts:TAGS_PER_ORG_MODE` is 50,000. These are distinct from selection limits.
- Preserve existing test/live separation, tag-type policy, loan windows, holder loss reports, import, remote enrollment, read-back verification and refusal codes. A rebinding never upgrades evidence.
- Basic can represent unrelated tenant rows if independently enrolled, with radio-level correlation. The present SUN URL identifies one keyset. Do not distribute its key among unrelated tenants. Use [PassBook as the shared physical issuer](public-supply.md) for multi-organization cards or select a single organization as physical issuer. Cross-organization use always requires distinct audience credentials.
- If the hardware review reopens, add richer profiles through [typed evidence](api-contracts.md). Move effective decisions to the [same selector](credential-selection.md) for online and delegated modes.
