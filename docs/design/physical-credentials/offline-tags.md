# Signed offline data on Basic tags and TrueTags

**Use three sizes of offline data.** A managed venue usually needs a signed local list and zero new tag bytes. For a portable reference, use the repository's signed handle. For a site that cannot distribute a person-by-person list, add a signed, compact set of time-limited benefits. Keep the format and verifier public. An integrity check or secret encoding alone cannot tell a reader who approved the data.

## What the reader may conclude

The terminal must name its required proofs **before** listening. Carry these as separate results through the reader, decision, display, audit and reconciliation. Use the lowest effective permission across reader, proof, authorization and connectivity.

| What is available | Who signed or authenticated what | Permitted claim |
| --- | --- | --- |
| UID or readable link, optionally a check digit or CRC | Nobody. A checksum can detect common transcription or transfer errors. | Found a possible reference. Only offer an explicitly allowed assisted lookup. |
| Basic or a separately issued static profile, plus a fresh signed local list | Issuer or delegated venue signed the list. Tag supplies a lookup value. | The list includes this value. Check a second factor where required. |
| Basic with signed record v1 | Issuer signed handles in this UID and issuer context. | A trusted reference matches a current local assignment. Cloning and stale assignment remain possible. |
| Basic with signed record v2 | Issuer signed product, time and unit references in the same context. | Low-risk eligibility without a personal roster under a current catalog, deny list and trusted clock. No proof of a unique original. |
| TrueTag with a static record only | Same issuer signature. No live verifier. | Same low-risk ceiling **only** on a separately configured, visibly staffed static-only workflow. Never advertise a verified TrueTag. |
| TrueTag with SUN checked now | Issuer verifier authenticated dynamic data, mapped the tag and accepted a higher counter. An optional issuer signature authenticates separate offline terms. | Verified message with that verifier's freshness history. Still require current eligibility and a writer. SUN has no reader nonce or binding to a purchase. |
| Java Card, DESFire or dual | The selected applet proves possession to a fresh challenge or a native application authenticates under its own keys. | Apply the chosen [card's policy](credential-profiles.md). A transaction receipt adds evidence of a protected change when that operation is supported. |

A dedicated offline job can require **both** the SUN verifier and the signed terms. Check the same physical presentation, stable UID against authenticated chip identity, inventory generation, issuer and product at the verifier. Resolve a shared card only via the [central verifier](public-supply.md). Do not write a universal person record on it. An explicit static-only option concerns separate, issuer-specific inventory approved for this risk. No automatic switch during an outage, after a malformed record, a failed MAC, a missing key or an old counter. Reject the attempt and offer a different authorized credential as a new action.

## What exists in the checkout

At the [main baseline](existing-system.md), `src/shared/tag-record.ts:encodeRecordBody` defines big-endian v1. Byte 0 is `11` hex for the P-256 profile. Bytes 1–2 are key ID and `((count−1)<<1) | personBit` with upper nibble zero. Bytes 3–5 are unsigned minutes since 2026-01-01 00:00 UTC, byte 6 is 30, 90 or 255 days, bytes 7–8 are the serial. One to eight 8-byte handles follow. Append a 64-byte raw ECDSA P-256 signature using SHA-256. The reserved algorithm identifier is insufficient to enable another suite.

`src/shared/tag-record-sign.ts:recordSignedInput` covers `"PBTR" || 01 || orgUUID[16] || mode || tech || uidLength || uid || body`. Live is 0, test 1, Type 2 is 1 and a recognized 424 is 2. `canonicalRecordUid` permits stable 4, 7 and 10-byte IDs. Reject random IDs, 4-byte `08` prefixes, uncertain byte order, ISO 15693 IDs and unrecognized chip types. Web NFC cannot establish the 424 product here. The URI itself lies outside that signature. Verify the expected public link separately where required. Never navigate a scanned URL to decide.

- `src/shared/contracts/tag-records.ts` and `scan-session.ts` describe a possible roster of up to 64 keys and 50,000 subjects. Look up `k = SHA-256(01 || handle)[0:16]`. Require `r = SHA-256(body)[0:8]`, assignment validity, correct signing-key epoch and a usable linked pass. The v1 subject projection holds at most eight pass references. A single person handle can stand for many passes if the reader has a complete, separately versioned projection. For the ninth and later pass, use signed pages with total count and completeness digest or require a connected authority. Never silently take the first eight.
- The format, test vectors, some write and batch contracts already exist. `src/worker/modules/nfc/tag-writes.ts:startedOf` returns `record: null`. The TrueTag programming script emits the URI. `src/web/scan/machine/reduce-read.ts` stops raw NFC offline. `src/worker/modules/scan/{roster,batch}.ts` do not implement the complete tag path. A passing codec test does not imply offline admission works.
- At managed sites, first consider a site-scoped index over the already present reference and stable UID, prepared at a trusted presentation. Follow [offline policy](offline-architecture.md) for caching, sealing and expiry. An existing one-way database reference cannot produce the raw identifier. A signature on a list does not authenticate the object being scanned.

## Proposed v2 for portable eligibility

Use this only for opt-in, low-risk, issuer-specific products such as a day of public skating. The offline reader still needs a signed product catalog, current public keys, policy, revocations, reliable time and a durable journal. It can omit an attendee roster. A lone phone with none of that state cannot validate a mystery card.

Use fixed widths and a catalog dictionary. A full UUID, descriptive text, URL, JSON and repeated timestamps would dominate each benefit. Small arbitrary files gain little from general compression, which also adds decoder limits and failure modes. Keep full COSE grants on larger cards. Never shorten a digital signature to make it fit. A separate check digit is redundant here. For printed manual references it is useful for typing errors.

| Offset in payload | Bytes | Encoding and invariant |
| --- | --- | --- |
| 0 | 1 | `21` hex, v2 with ECDSA P-256/SHA-256 only |
| 1 | 1 | Key ID within issuer, mode and product audience. Do not recycle while old records or sync windows exist. |
| 2 | 1 | Low three bits give number of entries minus one, all other bits zero |
| 3–5 | 3 | Issue minute, same epoch as v1 |
| 6 | 1 | Lifetime in hours, 1–255. Issuer and reader policy can shorten it. |
| 7–8 | 2 | Increasing serial for this handle and key epoch. Retire the handle before wrap. |
| 9–16 | 8 | Random per-issuance-subject handle, unique under issuer and mode, collision checked. Rotate on reassignment. |
| 17 onward | 7 each | Catalog version u8, product u16, unit alias u16, start hour offset u8, duration hours u8. All integers unsigned big endian. |
| Final 64 | 64 | `r[32]` followed by `s[32]` over the v2 signed input, exactly 64 bytes |

Sign the v1 contextual structure with signed-input version byte **02**, the complete v2 body and a **distinct v2 signing key**. Use a maintained library implementing [FIPS 186-5](https://csrc.nist.gov/pubs/fips/186-5/final) and the [Web Crypto ECDSA encoding](https://www.w3.org/TR/WebCryptoAPI/#ecdsa). The key registry binds issuer, mode, audience, profile, epoch and validity. Never accept a key sent by a tag. Select the registry from the trusted transaction context. Do not search across issuers until a signature verifies.

- Map each version and product to one immutable resource, benefit class, entry rule, audience, site, effective interval, minimum evidence and priority. Never reuse version numbers under that key. Rotate early when either counter approaches its limit. Refuse unknown versions, duplicate entries, mismatched context, ambiguous UID, unsupported suite or length, nonzero reserved bits and empty durations.
- A unit alias distinguishes independently issued units for this handle and catalog. Assign it collision-free. Keep the same underlying entitlement ID across refreshes. Sort by (catalog, product, unit), require unique aliases per catalog and handle. A duplicate alias after refresh cannot create another ticket. A pass assignment's lifetime is the intersection of record, entry, policy, key, event and lease intervals. Use half-open UTC intervals. Require `start + duration ≤ lifetime` without integer wrap. For finer time limits the catalog can only narrow a grant.
- Restrict no-roster mode to repeatable benefits or explicitly accepted low-risk observations. A copied unit can appear at multiple readers. For conserved entries require an authoritative assignment and a single writer with capacity. For a member with guest privileges use [party admission](party-admission.md). Never decrement a public field, authorize a purchase, disclose an identity, decide staff access or assert a remaining balance from these bytes.
- The issuer promises completeness only for the catalog purpose being issued. If all relevant entries do not fit, use a person handle and complete roster, a different card or a connected decision. Never select a paid substitute because a membership was omitted. A catalog can explicitly allow a repeatable membership to stand alone. No negative inference about other benefits from absence.

## Byte budget on real media

**Basic.** For `https://passbook.mobile/t/` and a 22-character ASCII reference, the short URI record is 45 bytes. Follow it with a short Unknown TNF record `55 00 L [payload]`. Change the URI flags from `D1` to `91`. There is no type, ID, base64 or JSON overhead in that second record. Reuse this representation for consistency with the v1 writer. Only trust the exact two-record layout under an enabled profile. Reject duplicate or chunked additions.

Allow two TLV length/header bytes while NDEF is at most 254 bytes, four thereafter, and one terminator. Preserve all required lock and memory TLVs, gaps and write boundaries. Measure the actual capability container (CC), locks and free area. [NXP NTAG21x tables 4–7](https://www.nxp.com/docs/en/data-sheet/NTAG213_215_216.pdf#page=16) give the following **factory examples**. All totals include preserved metadata in the advertised data area. The CC itself is outside it.

| Medium | Usable window | v1 with link, 1 / 2 / 8 handles | v2 with link, 1 / 2 / 8 entries | Decision |
| --- | --- | --- | --- | --- |
| Identifier without writable space | 0 B | — | — | Site list only |
| Type 2, 48 / 128 B free | As measured | 132 / 140 / 188 B | 139 / 146 / 188 B | Link alone needs 48 B. No signed addition. |
| NTAG213 | 144 B, preserve `01 03 A0 0C 34` | 137 / 145 / 193 B | 144 / 151 / 193 B | One handle or one entry. No byte spare for v2. |
| NTAG215 | 496 B of 504 B | 132 / 140 / 188 B | 139 / 146 / 188 B | Prefer for new multi-entry Basic stock. |
| NTAG216 | 872 B of 888 B | 132 / 140 / 188 B | 139 / 146 / 188 B | Same eight-entry protocol ceiling. |

The raw payload costs `73 + 8n` or `81 + 7n` bytes. With this URI and Type 2 framing add 51, then add any preserved bytes. A five-byte factory prefix leaves no flexibility on the 213. Recompute for a different host, issuer link, preformatted media or write protection. Never erase the lock-control TLV to gain space. `src/shared/tag-record-fit.ts:maxRecordHandles` uses nominal pages, standard framing and a conservative 99-byte SUN record estimate. Treat these as estimates, not the final layout check.

**TrueTag.** [NXP NT4H2421Gx §§8.2.3, 8.6, 9.3.1, 10.8–9](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf) and [AN12196 §§5.11–12](https://www.nxp.com/docs/en/application-note/AN12196.pdf) distinguish three files and their access conditions. Use this design only on owner-controlled blank stock qualified for the exact configuration.

| File | Proposed use | Byte calculation |
| --- | --- | --- |
| 01 · E103 | Capability container advertising the enforced permissions | 32 B reserved, 23 B factory content |
| 02 · E104 | Preserve the existing dynamic URI and SDM configuration | For `passbook.mobile` and `k0000001`, `sunTemplate` emits 2-byte NLEN plus 85 B URI in 256 B. Mirrored fields start at 36 and 71 from the start of the file. |
| 03 · E105 | Optional issuer-local signed record in a proprietary 128-byte file | Binary payload starting at offset 0, length inferred from version and count. Require all remaining bytes zero. v1 up to six handles (121 B), v2 up to six entries (123 B). Seven require 129 or 130 B. |

File 03 ships with Read K2, Write K3, Read&Write K3 and Change K0. [NXP tables 6–9](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf#page=11) distinguish these enforced rights from the advertised CC. For a public, non-personal eligibility file, propose **Read free, Write K3, Read&Write never, Change K0**, with Full communication for authenticated writes. Verify ownership of K0 and K3 and ensure the file holds no private data before allowing free reads. Change the CC's proprietary-file read/write descriptors from `82 83` to `00 83` and verify the actual file settings separately.

[NXP §10.9.2](https://www.nxp.com/docs/en/data-sheet/NT4H2421Gx.pdf#page=79) specifies plain ISOReadBinary with free read access. Require a successful read without keys, authenticated secure write and byte-for-byte read-back on the actual lot. A 128-byte payload may require chaining at the negotiated frame size. Only count on the documented tear protection within its single-frame conditions. Regardless of the frame, verify the signature, journal the operation and block release of incomplete jobs. File settings, CC, E105, E104 and backend updates are separate.

A normal online reader never fetches E105. For the explicitly configured dual-proof check, finish reading E104 first. Intervening commands can make a later SDM read advance the counter again. Then select E105 and read at most 128 bytes. A static-only reader need not fetch E104. Do not change SDM or clear its counter when updating terms. A fixed UID is required for this version. Opening the file exposes a stable identifier and activity hints to any observer. Exclude sensitive affiliations, multi-issuer cards and any configuration promising anti-tracking. Keep the factory-protected file untouched for ordinary shared TrueTags.

**Alternative.** In E104 the two-record message with NLEN uses 171–227 B for v1 and 178–227 B for v2 on that host and slug. Both fit on paper within the file and the current `ntag424/file-settings.ts:PLAIN_WRITE_MAX` of 248. The second record changes NLEN, URI flags, fast reader assumptions and personalization. PassBook sets equal MAC input and output offsets. The additional static bytes do not gain SUN authentication. Reject this layout on the short, fixed-length lane. Consider it only as an independently provisioned, measured profile if E105 access cannot be qualified.

## Reproducible one-entry example

All values are synthetic. The following lines concatenate within each field. The test key is public. In test mode for issuer `019b76da-a800-7001-8000-000000000001` and Type 2 UID `04123456789abc`, key 10 signs serial 11. Issued 2027-01-01 00:00 UTC, record lifetime 24 hours. Catalog 1 maps product 23 to repeatable public skating. Unit 9 is valid from issuance until 10:00 exclusive, subject to shorter local policy. The signature input is exactly `context || body`.

```text
context   5042545202019b76daa8007001800000000000000101010704123456789abc
body      210a0008052018000b08182838485868780100170009000a
public    04
          6ee98edde1942bffc94940dfbb2cee504329c8992f72d69d58db077d3bdb4626
          311bf4a4ed45e56931d6422551cc50e021c6ca6d976254005111b04afed9f7f7
signature 42596817e075942bd122dc75ca9fb5abc7784b0ac5969b94ea23f9cae5496caa
          af6b05ade0b08c100b5f903c737951066eec73b7531afd7b7f4d5154e40008df
```

The factory Type 2 data area is `01 03 A0 0C 34 | 03 88 | 91 01 29 55 04 | ASCII("passbook.mobile/t/0123456789ABCDEFGHIJKL") | 55 00 58 | body | signature | FE`. That is 5 + 2 + 45 + 3 + 24 + 64 + 1 = 144 B. The 31-byte context and public point live off tag. Verified in software using Python cryptography and Node Web Crypto. Changing the final body byte from `0a` to `11` failed signature verification. These are format checks only.

## Issue, renew and reconcile

1. The issuer opts into an offline purpose, risk cap and retention. At an authorized presentation, read CC, technology, UID, write state and current generation. Lock the inventory job to that credential and exact target layout. Check signer capability and reader versions before writing. Carry the public record over the bridge as bounded unpadded base64url, at most 183 characters for 137 bytes.
2. Check the issuer, approval, current assignment, exact fit, complete benefit set and revocation state before signing. Stage a new generation and reserve a unique serial. For roster-backed issuance leave the previous assignment authoritative until verified activation, except when revoked. For no-roster issuance account for the full exposure window **before** signing, including overlap with any previously signed image. Require an authoritative roster if overlap would be unsafe. Sign centrally. For Type 2, commit the NDEF length last with an empty in-progress length and page-preserving writes. Always read back the entire message before any permitted irreversible lock. A locked tag needs replacement or a list refresh within the existing record's validity.
3. Treat a torn write as unknown. On retap compare bytes, job and issuer authority. Finish a verified pending job once, resume writing only the same staged version or quarantine. A signature alone cannot convey backend activation. In strict mode distribute an active-record digest before admission. In no-roster mode **issuance of a signature itself authorizes the stated interval**, including a signed image that escapes before acknowledgement. Use short windows and include abandoned serials in the next denial set. Require a roster if that risk is unacceptable.
4. Before reading, verify the authorized job, anchored policy bundle, required proof types and clock. Enforce the exact layout and contextual signature, issue and expiry bounds, serial floor, any required current-record match, denial set and complete eligible set. For a dual-proof job require live SUN verification and a durable counter claim for the same presentation before admitting. Apply [selection](credential-selection.md) and the appropriate [offline authority](offline-architecture.md). Maximum low-risk membership policy age 24 h and event age 8 h, always shorter if configured. A current v1 roster can expire much sooner. Trust no stale clock after a reboot. Require an alternate check on expiry. No self-serve refresh by changing the phone clock.
5. Record transaction ID, reader sequence, policy digest, exact selected entry, decision, original proof levels and reason in the encrypted local journal before success. Reconcile by ID, validate selected grant and original issuer context, flag a delayed denial or duplicate and preserve the original result. A delayed SUN check can add a finding. Never backdate a stronger admission. Reset cached roles, references and allocations on transfer. An isolated list cannot see an immediate suspension, replacement or photo change.

## Repository changes and release tests

| Boundary | Proposed change |
| --- | --- |
| Shared | Extend `src/shared/tag-record{,-fit,-issue,-sign}.ts` via separate v2 codec and negotiated coverage. Extend `contracts/{tag-records,nfc-tag-writes,scan-session,scan-batch-item}.ts`. Preserve v1 and `test/vectors/tag-record.json`. Use full scoped body digests for v2 and deny noncanonical encodings. |
| Issue | `src/worker/modules/nfc/{tag-writes,tag-write-commit,program-script,program-seal,program-rekey,program-commit}.ts`. Check whether K3 was actually taken into custody on imported media. Add explicit E105 capability and settings verification. No upgrade by inference. |
| Read | Teach `ios/PassBookScanner/{TagProbe,NdefRecords}.swift` and Android `protocol/{NdefReader,NdefRecords}.java` plus `TagSessionIo.java` to surface both records or the qualified file. Carry through the native reader schema, `src/web/scan/input/reader/{ndef,read-type2,read-type4}.ts`, tag writer, Web NFC where technically supported and `sdk/python/src/passbook/station/_relay.py`. First-URI-only readers stay on the existing path. |
| Offline | Add tag-specific roster generation, clock and proof checks in `scan/{roster,offline-policy}.ts`, `src/web/scan/{machine/reduce-read,offline/roster,offline/seal}.ts`. In `scan/batch.ts` open `item.tag.sealed` under the declared organization key separately from the per-device code envelope. Keep `t:…` out of code lookups. Preserve `decidedLevel: basic` for legacy static decisions and a separate deferred `sunCheck`. Add explicit proof fields in a versioned successor. |
| Tests | Extend `src/shared/tag-record*.test.ts`, tag-write and reader fixtures, `ntag424/sim/{program,verify-tap}.test.ts`, iOS TagWriteTests, Android NdefReader and NdefRecords tests, Python station and scanner batch tests. |

Require full, short, overlong, random-ID, missing-key, wrong mode, wrong catalog, 1/6/7/8-record, ninth-pass, torn, duplicated, clock rollback and abandoned-job fixtures. Test the exact stock and readers against occupied TLVs, locked pages, E105 rights, frame sizes, counter progression, iOS automatic NDEF reads and Android reader mode. Reject truncation, unexpected fallback, imported keys of uncertain control or an unauthorized history disclosure.
