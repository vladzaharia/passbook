# Signed offline data on Basic tags and TrueTags

**Compact v1 is the signed offline record.** Each signed image carries one scoped handle and one to eight time-limited entries. A signed catalog fixes whether a roster is required before the issuer signs. A missing roster never changes the rule. A venue using only a local list can leave the tag unchanged.

## What the reader may conclude

The terminal must name its required proofs **before** listening. Carry these as separate results through the reader, decision, display, audit and reconciliation. Use the lowest effective permission across reader, proof, authorization and connectivity.

| What is available | Who signed or authenticated what | Permitted claim |
| --- | --- | --- |
| UID or readable link, optionally a check digit or CRC | Nobody. A checksum can detect common transcription or transfer errors. | Found a possible reference. Only offer an explicitly allowed assisted lookup. |
| Basic or a separately issued static profile, plus a fresh signed local list | Issuer or delegated venue signed the list. Tag supplies a lookup value. | The list includes this value. Check a second factor where required. |
| Basic with signed v1 and a roster | Issuer signed a scoped handle, product, unit and time window for this UID. | Match the current assignment and the selected entry against the complete site list. A copy can still verify. |
| Basic with signed v1 and no personal roster | Same compact record. The issuer accepts the exposure during its signed window. | Low-risk repeatable eligibility under a current signed catalog, denial state and trusted clock. No proof of a unique original. |
| TrueTag with a static record only | Same issuer signature. No live verifier. | Same low-risk ceiling **only** on a separately configured, visibly staffed static-only workflow. Never advertise a verified TrueTag. |
| TrueTag with SUN checked now | Issuer verifier authenticated dynamic data, mapped the tag and accepted a higher counter. An optional issuer signature authenticates separate offline terms. | Verified message with that verifier's freshness history. Still require current eligibility and a writer. SUN has no reader nonce or binding to a purchase. |
| Java Card, DESFire or dual | The selected applet proves possession to a fresh challenge or a native application authenticates under its own keys. | Apply the chosen [card's policy](credential-profiles.md). A transaction receipt adds evidence of a protected change when that operation is supported. |

A dedicated offline job can require **both** the SUN verifier and the signed terms. Check the same physical presentation, stable UID against authenticated chip identity, inventory generation, issuer and product at the verifier. Resolve a shared card only via the [central verifier](public-supply.md). Do not write a universal person record on it. An explicit static-only option concerns separate, issuer-specific inventory approved for this risk. No automatic switch during an outage, after a malformed record, a failed MAC, a missing key or an old counter. Reject the attempt and offer a different authorized credential as a new action.

## Reader prerequisites

Use only a stable canonical 4, 7 or 10-byte identifier. Reject random IDs, four-byte identifiers beginning with `08`, uncertain byte order and unsupported technologies. Web NFC cannot establish the 424 product here. Validate the URI separately when required. Never navigate a scanned URL to decide.

The signed roster can page over any subject's eligible passes. Require a signed total and completeness digest or a connected authority for an incomplete set. A ninth eligible pass must never disappear because a tag or page holds eight entries. For list-only lookup prepare the site-scoped index during a trusted presentation. An existing one-way reference cannot recover the observed identifier. See [current code](existing-system.md) and [offline policy](offline-architecture.md).

## Compact entitlement record v1

Use this format for opt-in issuer-specific products such as a day of public skating. All readers need a signed catalog, current public keys, local policy, revocations, reliable time and a durable journal. Roster-backed admission additionally requires a current authoritative assignment. Only a separately approved low-risk policy may omit the roster. An unprepared phone cannot validate a mystery card.

Use fixed widths and a catalog dictionary. A full UUID, descriptive text, URL, JSON and repeated timestamps would dominate each benefit. Small arbitrary files gain little from general compression, which also adds decoder limits and failure modes. Keep full COSE grants on larger cards. Never shorten a digital signature to make it fit. A separate check digit is redundant here. For printed manual references it is useful for typing errors.

| Offset in payload | Bytes | Encoding and invariant |
| --- | --- | --- |
| 0 | 1 | `11` hex. High nibble 1 selects the release version. Low nibble 1 selects ECDSA P-256 with SHA-256. Reject other values. |
| 1 | 1 | Key ID within issuer, mode and product audience. Do not recycle while old records or sync windows exist. |
| 2 | 1 | Low three bits give number of entries minus one, all other bits zero |
| 3–5 | 3 | Issue minute, unsigned minutes since 2026-01-01 00:00 UTC |
| 6 | 1 | Lifetime in hours, 1–255. Issuer and reader policy can shorten it. |
| 7–8 | 2 | Increasing serial for this handle and key epoch. Retire the handle before wrap. |
| 9–16 | 8 | Random per-issuance-subject handle, unique under issuer and mode, collision checked. Rotate on reassignment. |
| 17 onward | 7 each | Catalog version u8, product u16, unit alias u16, start hour offset u8, duration hours u8. All integers unsigned big endian. |
| Final 64 | 64 | Raw signature `r[32] || s[32]` over the v1 signed input |

Sign exactly `"PBTR" || 01 || orgUUID[16] || mode || tech || uidLength || uid || body`. The prefix is four ASCII bytes. The context version, mode (live 0, test 1), technology (Type 2 is 1, qualified 424 is 2) and UID length each take one byte. Use canonical UUID bytes and the observed UID in their specified order. The body is the first `17 + 7n` bytes. Use a maintained [FIPS 186-5](https://csrc.nist.gov/pubs/fips/186-5/final) implementation and [Web Crypto ECDSA encoding](https://www.w3.org/TR/WebCryptoAPI/#ecdsa). Choose the release key from the trusted issuer, mode, audience, profile, epoch and validity. Never import trust from the tag.

**Validation.** Require `1 ≤ n ≤ 8`, a count byte of `n−1` and exactly `81 + 7n` bytes including the signature. In E105 the count determines the exact record span. Require zero padding in the remaining space. Verify the signature over the recorded bytes before applying the catalog.

- Map each version and product to one immutable resource, benefit class, entry rule, audience, site, effective interval, minimum evidence and priority. Never reuse version numbers under that key. Rotate early when either counter approaches its limit. Refuse unknown versions, duplicate entries, mismatched context, ambiguous UID, unsupported suite or length, nonzero reserved bits and empty durations.
- A unit alias distinguishes independently issued units for this handle and catalog. Assign it collision-free. Keep the same underlying entitlement ID across refreshes. Sort by (catalog, product, unit), require unique aliases per catalog and handle. A duplicate alias after refresh cannot create another ticket. A pass assignment's lifetime is the intersection of record, entry, policy, key, event and lease intervals. Use half-open UTC intervals. Require `start + duration ≤ lifetime` without integer wrap. For finer time limits the catalog can only narrow a grant.
- Restrict no-roster mode to explicitly approved, repeatable, low-risk eligibility. A copied unit can appear at multiple readers. For conserved entries require an authoritative assignment and a single writer with capacity. For a member with guest privileges use [party admission](party-admission.md). Never decrement a public field, authorize a purchase, disclose an identity, decide staff access or assert a remaining balance from these bytes.
- At issue, promise completeness only for the chosen purpose. If all relevant entries do not fit, select a larger supported layout, a site list with complete coverage or a connected decision before the visit. Never select a paid substitute because a membership was omitted. A catalog can explicitly allow a repeatable membership to stand alone. No negative inference about other benefits from absence.

## Byte budget on real media

**Basic.** For `https://passbook.mobile/t/` and a 22-character ASCII reference, the short URI record is 45 bytes. Follow it with a short Unknown TNF record `55 00 L [payload]`. Change the URI flags from `D1` to `91`. There is no type, ID, base64 or JSON overhead in that second record. Only trust the exact two-record layout under an enabled profile. Reject duplicate or chunked additions.

Allow two TLV length/header bytes while NDEF is at most 254 bytes, four thereafter, and one terminator. Preserve all required lock and memory TLVs, gaps and write boundaries. Measure the actual capability container (CC), locks and free area. [NXP NTAG21x tables 4–7](https://www.nxp.com/docs/en/data-sheet/NTAG213_215_216.pdf#page=16) give the following **factory examples**. All totals include preserved metadata in the advertised data area. The CC itself is outside it.

| Medium | Usable window | v1 with link, 1 / 2 / 8 entries | Decision |
| --- | --- | --- | --- |
| Identifier without writable space | 0 B | — | Site list only |
| Type 2, 48 / 128 B free | As measured | 139 / 146 / 188 B | Link alone needs 48 B. No signed addition. |
| NTAG213 | 144 B, preserve `01 03 A0 0C 34` | 144 / 151 / 193 B | Exactly one v1 entry. No byte spare. |
| NTAG215 | 496 B of 504 B | 139 / 146 / 188 B | Prefer for new multi-entry Basic stock. |
| NTAG216 | 872 B of 888 B | 139 / 146 / 188 B | Same eight-entry protocol ceiling. |

The signed v1 payload costs `81 + 7n` bytes (88–137 B). With this URI and Type 2 framing add 51, then add any preserved bytes. A five-byte factory prefix leaves no flexibility on the 213. Recompute for a different host, issuer link, preformatted media or write protection. Never erase the lock-control TLV to gain space. Calculate the entry count from measured free space at the actual offset.

**TrueTag.** [NXP NT4H2421Gx §§8.2.3, 8.6, 9.3.1, 10.8–9](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) and [AN12196 §§5.11–12](https://www.nxp.com/docs/en/application-note/AN12196.pdf) distinguish three files and their access conditions. Use this design only on owner-controlled blank stock qualified for the exact configuration.

| File | Proposed use | Byte calculation |
| --- | --- | --- |
| 01 · E103 | Capability container advertising the enforced permissions | 32 B reserved, 23 B factory content |
| 02 · E104 | Preserve the existing dynamic URI and SDM configuration | For `passbook.mobile` and `k0000001`, `sunTemplate` emits 2-byte NLEN plus 85 B URI in 256 B. Mirrored fields start at 36 and 71 from the start of the file. |
| 03 · E105 | Optional issuer-local v1 record in a proprietary 128-byte file | At offset 0. Six entries need 123 B, followed by five zero bytes. Seven require 130 B and must be refused. |

File 03 ships with Read K2, Write K3, Read&Write K3 and Change K0. [NXP tables 6–9](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf#page=11) distinguish these enforced rights from the advertised CC. For a public, non-personal eligibility file, propose **Read free, Write K3, Read&Write never, Change K0**, with Full communication for authenticated writes. Verify ownership of K0 and K3 and ensure the file holds no private data before allowing free reads. Change the CC's proprietary-file read/write descriptors from `82 83` to `00 83` and verify the actual file settings separately.

[NXP §10.9.2](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf#page=79) specifies plain ISOReadBinary with free read access. Require a successful read without keys, authenticated secure write and byte-for-byte read-back on the actual lot. A 128-byte payload may require chaining at the negotiated frame size. Only count on the documented tear protection within its single-frame conditions. Regardless of the frame, verify the signature, journal the operation and block release of incomplete jobs. File settings, CC, E105, E104 and backend updates are separate.

A normal online reader never fetches E105. For the explicitly configured dual-proof check, finish reading E104 first. Intervening commands can make a later SDM read advance the counter again. Then select E105 and read at most 128 bytes. A static-only reader need not fetch E104. Do not change SDM or clear its counter when updating terms. A fixed UID is required for this version. Opening the file exposes a stable identifier and activity hints to any observer. Exclude sensitive affiliations, multi-issuer cards and any configuration promising anti-tracking. Keep the factory-protected file untouched for ordinary shared TrueTags.

**Alternative.** In E104 the two-record message with NLEN uses 178–227 B for v1 on that host and slug. This fits on paper within the file and the current `ntag424/file-settings.ts:PLAIN_WRITE_MAX` of 248. The second record changes NLEN, URI flags, fast reader assumptions and personalization. PassBook sets equal MAC input and output offsets. The additional static bytes do not gain SUN authentication. Reject this layout on the short, fixed-length lane. Consider it only as an independently provisioned, measured profile if E105 access cannot be qualified.

## Reproducible one-entry example

All values are synthetic. The example uses release v1. The following lines concatenate within each field. Only the verification key is included. In test mode for issuer `019b76da-a800-7001-8000-000000000001` and Type 2 UID `04123456789abc`, key 10 signs serial 11. Issued 2027-01-01 00:00 UTC, record lifetime 24 hours. Catalog 1 maps product 23 to repeatable public skating. Unit 9 is valid from issuance until 10:00 exclusive, subject to shorter local policy. The signature input is exactly `context || body`.

```text
context   5042545201019b76daa8007001800000000000000101010704123456789abc
body      110a0008052018000b08182838485868780100170009000a
public    04
          446fddadf5f8608e9a0a1080ce5366f613abb32f8461d17d1cacaedf8663f6d6
          beb2fd9ae251278c22790e45291e18d58ce2f4c0b3e28e10e9292b09f883bd9c
signature ca042db5b661f8269451e32ab4d0c41ac5b30eec2aee20fa166414b44017658f
          0859fa66a42dee8aebd4a16c19c80d215e4e67f5d0d5107be626721fea6e6532
```

The factory Type 2 data area is `01 03 A0 0C 34 | 03 88 | 91 01 29 55 04 | ASCII("passbook.mobile/t/0123456789ABCDEFGHIJKL") | 55 00 58 | body | signature | FE`. That is 5 + 2 + 45 + 3 + 24 + 64 + 1 = 144 B. The 31-byte context and public point live off tag. Verified in software using Python cryptography and Node Web Crypto. Changing the final body byte from `0a` to `11` failed signature verification. These are format checks only.

## Issuer controls before the first write

Use one schema across the issuer, reader, writer, sealed import and signed policy. Require tested read and write capability separately. Key records by issuer, mode, audience, assignment generation and the full SHA-256 digest of `context || body`. Provision signing keys and publish the matching catalog before issue. UID lookup and dynamic SUN verification remain independent operations.

The following responsibilities apply to Type 2 and the optional issuer-local 424 file alike. Use the [existing tag jobs](enrollment.md) and [scoped records](database.md). A signed catalog, local authorization policy and active roster serve different purposes.

| Proposed owner and boundary | Commit condition |
| --- | --- |
| Issuer security officer and platform custody service · `credential-offline/{record-keys,repo-record-trust}.ts` | Provision a purpose-restricted P-256 key and distinct catalog/policy credentials through the issuer trust-revision route. Register only references and public material in `credential_key_refs`. Pin issuer, mode, audience, profile, epoch, key ID and validity. Independently approve trust. A policy for one audience must never resolve another audience’s signer. |
| Issuer administrator · `nfc/{routes-record-catalogs,record-catalog,repo-record-issues}.ts` | Publish the approved immutable dictionary through the [catalog route](api-contracts.md). Pin a catalog version, product ID, purpose, evidence, roster rule, expiry and exposure limit. Enforce one interpretation per key epoch, version and product. The signed snapshot binds the dictionary digest. Revocation can narrow rights immediately at the issuer. Broader terms require a distinct catalog version and new issue. |
| NFC service · `nfc/record-issuer.ts` called by `tag-writes.ts:startWrite` or the authorized 424 job step | In one guarded D1 batch reserve the job and step, serial, assignment generation, exact ordered units, full input digest and any exposure. Freeze these before calling custody. Recheck grant, issuer, key, policy and assignment when recording the returned result. No browser or scanner receives a private signing key. |
| Issuer revocation service and scanner service · `credential_revocations`, `credential_snapshots` and `scan/roster.ts` | Publish signed denial sequences by audience. Deny on any missing interval, stale series, compromised key, rejected serial or revoked assignment. Include pending risk from abandoned issues. A recovered authority cannot reuse a serial or silently reduce a denial watermark. |

**Example.** In catalog 4 product 18 requires a roster and product 19 explicitly admits repeatable public skating without one. Issue different signed images under compact v1. A missing list stops product 18. A reader cannot replace 18 with 19. An active-snapshot check is required for 18 even after successful local signature verification. Product 19 still needs trusted time, keys, policy and current denials. Keep the same roster rule for every entry in one image. Refuse a mixed request or require the full roster for an explicitly roster-bound product set.

The signing call runs outside D1. Use the job, step and immutable digest for exact recovery. Expose only a verified result recorded under that reservation. If the result is uncertain, reconcile the custody receipt or retain the serial as potentially signed, charge its entire risk interval and publish its denial. An exact retry cannot mint a second authorization. A record digest covers `recordSignedInput(context, body)`. Change `src/shared/tag-record-sign.ts:recordId` accordingly. Short prefixes are display hints only.

## Issue, renew and reconcile

1. The issuer opts into an offline purpose, risk cap and retention. At an authorized presentation, read CC, technology, UID, write state and current generation. Lock the inventory job to that credential and exact target layout. Check signer capability and reader versions before writing. Carry the public record over the bridge as bounded unpadded base64url, at most 183 characters for 137 bytes.
2. Check the issuer, approval, current assignment, exact fit, complete benefit set and revocation state before signing. Stage a new generation and reserve a unique serial. For roster-backed issuance leave the previous assignment authoritative until verified activation, except when revoked. For no-roster issuance account for the full exposure window **before** signing, including overlap with any previously signed image. Require an authoritative roster if overlap would be unsafe. Sign centrally. For Type 2, commit the NDEF length last with an empty in-progress length and page-preserving writes. Always read back the entire message before any permitted irreversible lock. A locked tag needs replacement or a list refresh within the existing record's validity.
3. Treat a torn write as unknown. On retap compare bytes, job and issuer authority. Finish a verified pending job once, resume writing only the same staged version or quarantine. A signature alone cannot convey backend activation. In strict mode distribute an active-record digest before admission. In no-roster mode **issuance of a signature itself authorizes the stated interval**, including a signed image that escapes before acknowledgement. Use short windows and include abandoned serials in the next denial set. Require a roster if that risk is unacceptable.
4. Before reading, verify the authorized job, anchored policy bundle, required proof types and clock. Enforce the exact layout and contextual signature, issue and expiry bounds, serial floor, any required current-record match, denial set and complete eligible set. For a dual-proof job require live SUN verification and a durable counter claim for the same presentation before admitting. Apply [selection](credential-selection.md) and the appropriate [offline authority](offline-architecture.md). Maximum low-risk membership policy age 24 h and event age 8 h, always shorter if configured. A current roster can expire much sooner. Trust no stale clock after a reboot. Require an alternate check on expiry. No self-serve refresh by changing the phone clock.
5. Record transaction ID, reader sequence, policy digest, exact selected entry, decision, original proof levels and reason in the encrypted local journal before success. Reconcile by ID, validate selected grant and original issuer context, flag a delayed denial or duplicate and preserve the original result. A delayed SUN check can add a finding. Never backdate a stronger admission. Reset cached roles, references and allocations on transfer. An isolated list cannot see an immediate suspension, replacement or photo change.

## Repository changes and release tests

| Boundary | Proposed change |
| --- | --- |
| Shared | Update `src/shared/tag-record{,-fit,-issue,-sign}.ts` in place. Publish only the compact v1 codec. Coordinate `contracts/{tag-records,nfc-tag-writes,scan-session,scan-batch-item}.ts`. Regenerate `test/vectors/tag-record.json` and native fixtures from this specification. |
| Issue | `src/worker/modules/nfc/{tag-writes,tag-write-commit,program-script,program-seal,program-rekey,program-commit}.ts`. Verify K3 custody at commissioning. At the station set and read back file 01 permissions alongside enforced file 02 and 03 settings. Require plain E105 reads and authenticated writes on the local profile. Prove unauthenticated writes fail and ordinary shared stock still blocks unauthenticated E105 reads. |
| Read | Teach `ios/PassBookScanner/{TagProbe,NdefRecords}.swift` and Android `protocol/{NdefReader,NdefRecords}.java` plus `TagSessionIo.java` to surface the URI and compact v1 record or the qualified file. Carry through the native reader schema, `src/web/scan/input/reader/{ndef,read-type2,read-type4}.ts`, tag writer, Web NFC where technically supported and `sdk/python/src/passbook/station/_relay.py`. Require complete capture for a signed-record job. |
| Offline | Add tag-specific roster generation, clock and proof checks in `scan/{roster,offline-policy}.ts`, `src/web/scan/{machine/reduce-read,offline/roster,offline/seal}.ts`. In `scan/batch.ts` open `item.tag.sealed` under the declared organization key separately from the per-device code envelope. Keep `t:…` out of code lookups. Record `decidedLevel: basic` for static decisions. Capture signature evidence and any deferred `sunCheck` separately. |
| Tests | Extend `src/shared/tag-record*.test.ts`, tag-write and reader fixtures, `ntag424/sim/{program,verify-tap}.test.ts`, iOS TagWriteTests, Android NdefReader and NdefRecords tests, Python station and scanner batch tests. |

Require full, short, overlong, random-ID, missing-key, wrong mode, wrong catalog, 1/6/7/8-record, ninth-pass, torn, duplicated, clock rollback and abandoned-job fixtures. Test the exact stock and readers against occupied TLVs, locked pages, E105 rights, frame sizes, counter progression, iOS automatic NDEF reads and Android reader mode. Reject truncation, unexpected fallback, keys of uncertain custody or an unauthorized history disclosure.
