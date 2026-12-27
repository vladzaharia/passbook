# Card data formats and interoperability vectors

**Scope.** These synthetic vectors belong to the [held card study](hardware-hold.md). Their deterministic encoding, replay checks and receipt examples can inform a separate software review. No new reader command or purse is enabled. The live [Basic and TrueTag formats](credential-profiles.md) and proposed [compact offline records](offline-tags.md) have separate framing and version numbers.

**Proposed protocol, major version 1.** The application messages are PassBook-specific. Use maintained implementations of the named cryptographic standards. None of these bytes identifies a registered payment, government or transit application. [Java Card](java-card.md) defines transport. [DESFire](desfire.md) uses protected native files in place of these APDUs.

## Encoding rules

Use [RFC 8949 §4.2.1](https://www.rfc-editor.org/rfc/rfc8949.html#section-4.2.1) core deterministic CBOR. Use definite lengths, shortest integer encodings, sorted map keys, no duplicates, no indefinite items, floats or trailing data. Permit only tag 18 at the specified COSE boundary. Limit nested data to eight levels, maps to 24 pairs, arrays to 32 entries and protocol messages to 1,536 bytes. Check bounds before allocation and signing. Parse embedded signed objects as separate bounded items. Reject unknown critical versions and wrong arities.

- `id` is a 16-byte byte string, UUIDv7 network byte order for database identifiers, random bytes for wire handles and challenges. `digest` is 32 bytes of SHA-256. `point` is a validated uncompressed P-256 public point (65 bytes). `u32` is 0 through 4,294,967,295. A counter never wraps. Use fixed fields in big-endian order unless a native protocol states otherwise.
- API dates use Unix milliseconds. CWT validity uses integer NumericDate **seconds**, start inclusive and expiry exclusive. Round expiry down and start up when narrowing a millisecond authorization. Reject empty windows. `mode` is 0 test or 1 live. A test key cannot verify a live object.
- Amounts are nonnegative, integer minor units, 0 through 2,147,483,647 on card. A debit requires a positive amount no greater than the allocation's remaining amount. Currency is an uppercase three-letter ISO 4217 code. Nonmonetary products have an issuer-defined unit in their own namespace. No direct conversion or overdraft.
- A monetary debit and a service consumption have separate schema discriminators. No endpoint accepts arbitrary data to sign. Unknown fields in fixed version-1 arrays fail. Future extensions require a negotiated version.

Why these formats? Fixed file offsets fit DESFire and make memory costs predictable. CBOR arrays and the limited CWT map keep Java messages compact, independently parseable and extensible by version. JSON is appropriate at the HTTP boundary, but its text encodings and number handling are awkward on card. ASN.1 DER remains appropriate for X.509 and CMS. ISO 7816 BER-TLV stays at application selection and standard protocol boundaries.

## Authentication objects

Use tagged [COSE_Sign1, RFC 9052 §§4.2, 4.4](https://www.rfc-editor.org/rfc/rfc9052.html#section-4.2) over the exact encoded payload. For this profile the protected map is `{1:-9,4:kid}` where `kid` is an eight-byte opaque selector, the unprotected map is empty, external AAD is a zero-length byte string and the signature is 64 bytes `r || s`. [RFC 9864 §2.1](https://www.rfc-editor.org/rfc/rfc9864.html#section-2.1) assigns ESP256, P-256 with SHA-256. Require fully specified support. Convert a platform's DER signature only through a tested standard encoding library. Scope key lookup by issuer, mode, use and version, treating `kid` alone as untrusted. Retain old verification keys through the evidence retention horizon.

Issuer certificates for card slots and reader permits are signed [CWT claims sets](https://www.rfc-editor.org/rfc/rfc8392.html), without an additional CWT tag. Use [RFC 8747](https://www.rfc-editor.org/rfc/rfc8747.html) to bind exactly one proof-of-possession key. [IANA's private range](https://www.iana.org/assignments/cwt) accommodates the negative labels below. A relying party must explicitly support this profile.

| Label | Type and meaning |
| --- | --- |
| 1, 3 | Issuer and audience, each a lowercase canonical UUID text string. Resolve them only under the configured federation. |
| 4, 5, 6 | Expiration, not-before and issue time as unsigned seconds. |
| 7 | `cti`, a fresh 16-byte credential or permit ID. Never a person or carrier number. |
| 8 | `{1:{1:2,-1:1,-2:x,-3:y}}`, a COSE EC2 public key for P-256 with two 32-byte coordinates. |
| −65537 | `[1,kind,mode,generation,policyFloor]`. Kind 1 presentation, 2 reader permit, 3 purse. |
| −65538 | `[scopeId,purposeMask,permissionMask]`. Scope is an opaque audience-specific credential handle or registered reader ID. |
| −65539 | `[organizationId,keyEpoch]`. The organization ID is binary. Key epoch selects the authorized trust version. |

For a credential or permit require all labels and an encoded size at most 384 bytes. Use distinct issuing keys for readers, grant credentials and purses. A permit cannot serve as a card certificate. `purposeMask` uses bits 0–6 for admission, access, service value, transit, purchase, identity and enrollment. `permissionMask` bits 0–4 are present, consume a right, debit, recover and synchronize. Refuse other bits and disallowed combinations. Privileged administration additionally requires the management channel. No load or key change follows from a reader permit.

An issuer-signed offline right is a separate Sign1 payload `[1, rightId, credentialCti, audienceId, resourceId, actionCode, class, units, validFrom, validTo, generation, policyVersion, authorityId, flags]`. IDs are binary. The class values 0–4 represent unlimited, single, counted, seat and claim. `units=0` is valid only for unlimited or a claim. `flags` bits 0, 1 and 2 mark exclusive state, permitted re-entry and user confirmation. Use a separate right for each seat. `resourceId` points into a verified policy manifest, never an unrestricted query. Require a maximum of 256 bytes including signature. Claims authorize only the single named fact. The initial signed units can decrease through local state. Replaying a signed initial grant can never replenish them.

## Session and operation binding

The following arrays describe the wire grammar. `bstr(object)` means the deterministic bytes of that object inside a byte string. The outer API intent also includes event, currency, any fare terms, selection, approvals and constraints. Sign or verify the whole intent in the authorized service. Derive the radio request from it, with a fresh unpredictable challenge and no account information.

```text
readerRequest = [1, op, transactionId, organizationId, mode, audienceId,
  readerId, purpose, actionCode, policyVersion, challenge, cardNonce,
  expiresAtSeconds, intentDigest, readerEphemeralPoint, selectedAID,
  publicResourceId, []]
open = [bstr(readerPermit), bstr(readerSignedRequest)]
presentation = [1, transactionId, requestDigest, cardNonce, credentialCti,
  generation, stateCounter, cardEphemeralPoint, grantsDigest]
presentationBody = [bstr(credential), bstr(cardSignedPresentation),
  [], remainingCounts]
query = [1, requestDigest, requestedRightIds]
selection = [1, requestDigest, queryDigest, credentialCti, generation,
  stateCounter, grantsDigest]
selectionBody = [bstr(cardSignedSelection), [bstr(signedRight), ...], remainingCounts]
effect = [1, op, transactionId, allocationOrRightId, generation,
  expectedCounter, amount, unit, merchantOrOperatorId]
receipt = [1, op, transactionId, allocationOrRightId, generation,
  newCounter, amount, remaining, unit, effectDigest]
```

Use purpose ordinals 0–6 in the same order as the mask. `actionCode` is a policy-local unsigned 16-bit mapping of the existing string action ID. Application operations are 1 present, 2 consume, 3 status, 4 debit and 5 issuer synchronization. The last requires a synchronize permit, an enrollment purpose, the same audience and the pinned issuer role. A service unit is a u16 product code. A monetary unit is the currency code. `selectedAID` is binary. `intentDigest` hashes the exact authenticated intent payload, excluding its signature. `requestDigest` hashes the exact reader request payload. `grantsDigest` covers the encoded pair `[grants,remainingCounts]`, in signed-right ID order with matching u32 counts. The public resource ID names only a shared context such as an event. Use an audience-defined public service ID for a private resource. Never send a seat, holder-specific claim, stable personal right ID or allocation reference in OPEN. The final array is reserved and must be empty. A kind-1 presentation returns a handle proof with empty grant and count arrays.

After verifying it, an authorized reader may send one **sealed** RIGHTS query signed with the same reader key. Request one or two sorted, distinct 16-byte IDs. The card verifies audience, permitted purpose, operation, action and the authorized resource mapping before any disclosure. No wildcard enumeration. Return a sealed selection body. `queryDigest` is SHA-256 of the exact deterministic query payload. Compare this digest, the request digest, credential, generation and unchanged counter with the verified session. Require exactly the requested set and a matching grants digest. A different choice or second query needs a fresh session. Disconnected readers resolve the handle in a signed, complete local index. Where privacy rules prohibit that index, obtain the scoped right reference from the consenting holder’s client or authorize online. The reader may keep the same RF hold for the query. For larger searches use the verifier's complete signed index, or an explicit narrowly scoped request. Absence from a two-grant response cannot justify fallback.

For a kind-3 purse, return no service grants. Replace `remainingCounts` with `[1,allocationId,programId,generation,counter,currency,ceiling,remaining,debitCap,policyDigest,acknowledgedCounter]`. The signed `grantsDigest` now covers `[[],purseState]`. Check the redundant counter and generation against the presentation. Only a debit permit for that program or an authorized recovery or synchronization permit can read this state. All responses remain sealed. A disabled purse can present only for recovery or management.

**Stream identity.** Service counters belong to `(credentialCti,slotGeneration)`, shared across all its mutable rights. Exclusive right generations must match that slot generation. Do not install an older or duplicate live image to refill a right. Version ordinary renewals separately. Settle and close before replacing a mutable generation. A purse uses `(allocationId,generation)` and a single currency. Check the original requested generation and expected counter, then advance by one. A two-ticket consumption produces one counter and receipt with two child effects. Initial counter zero is a signed provisioning fact. Acknowledgement never resets it.

**Confidential responses.** Require a vetted [RFC 9180 HPKE](https://www.rfc-editor.org/rfc/rfc9180.html#appendix-A.3) implementation in Base mode, suite `0x0010 / 0x0001 / 0x0001` (DHKEM P-256 with HKDF-SHA256, HKDF-SHA256, AES-128-GCM). Use one single-shot seal per message, recipient key from the authenticated peer request or presentation and a new encapsulation each time. Wire data is `enc[65] || ciphertextWithTag`. `info` is the ASCII string `passbook.mobile/credential/1`. HPKE associated data is deterministic CBOR `[requestDigest,selectedAID,op,direction]` with direction 0 to card or 1 to reader. Validate the inner signatures and transcript even when decryption succeeds. Base mode by itself supplies no sender authentication.

The initial open contains only public reader and service information, digests and per-operation values. Use a unique unpredictable challenge and an independently randomized field in any otherwise guessable intent before hashing. Do not send the underlying private intent in clear. Encrypt subsequent commands to the ephemeral card key from the verified proof. Encrypt receipts to the reader's authenticated ephemeral key. If an operation returns data, use `[1,requestDigest,bstr(signedReceipt)]` with a signed receipt or an appropriately typed status response. The protected receipt is deliberately reusable for recovery. Verify its semantic transaction fields and a fresh card proof before attributing a recovery to this encounter. Erase session keys on loss. Do not store plaintext in the page or in diagnostics. Require a protocol and implementation review before issuing keys. If the chosen product lacks this implementation, block this profile or qualify a separately specified standard secure channel.

**Mutation authorization.** Only inside an authenticated session accept a signed array `[1,requestDigest,bstr(effect),consentDigest]` from the authorized reader. The consent digest names the trusted approval record for this specific action or a signed, pre-agreed express policy. A [profile sharing decision](customer-consent.md) cannot authorize a debit or admission. A terminal signature does not prove a human saw the amount. Debit policy additionally requires an approved terminal and consent evidence, as specified in [stored value](stored-value.md). For two service units tied to different rights, allow only a same-authority consume variant with a two-element, sorted array of right IDs in the target field, amount 2, and the corresponding two remaining counts in the receipt. The card uses a single counter for the audience, checks both and commits both or neither.

`effectDigest` is SHA-256 of the canonical effect bytes. A different challenge or a recovery reader can establish another session for the same effect. The same transaction ID with a changed semantic effect is a conflict. A receipt is keyed by allocation or credential, generation and monotonic counter as well as by transaction ID. Never deduplicate by signature bytes.

## Synthetic debit vector

This independent fixture uses a USD purse with an initial authorized ceiling of 3,600 minor units and six preceding debits of 100. It has 3,000 remaining and counter 6. The ceiling here differs from the illustrative 3,000 starting program cap. Debit 1,250 at merchant ending `03`, allocation ending `02`, generation 3. Counter becomes 7, remaining 1,750. All identifiers and keys are synthetic. Concatenate hex lines without whitespace. This vector tests serialization and verification of the *inner* receipt, without RF framing, HPKE or a production trust anchor.

```text
effect, 63 bytes
89010450019d656720207123800000000000000150019d656720207123800000
000000000203061904e26355534450019d6567202071238000000000000003
SHA-256(effect)
e33c31b1268bfee18513707bb4e8787ddc183c9b114bf06b6a71be67cf98328e
receipt payload, 83 bytes
8a010450019d656720207123800000000000000150019d656720207123800000
000000000203071904e21906d6635553445820e33c31b1268bfee18513707bb4
e8787ddc183c9b114bf06b6a71be67cf98328e
public point, 65 bytes
04a4c1cf74ebd4eb06ba2d93184df0904f8736a814d9282577679171a4aa5815
a099643c68e571ced3c42bb63e69f38a5fd7a30f749340d86338696062ed4f1f
f6
tagged COSE_Sign1, 168 bytes
d2844da2012804480001020304050607a058538a010450019d65672020712380
0000000000000150019d656720207123800000000000000203071904e21906d6
635553445820e33c31b1268bfee18513707bb4e8787ddc183c9b114bf06b6a71
be67cf98328e584092a248051e6b2a911d75751ce001ba1dacd7d9432b0a028e
8d4c1c742be12f702f6308d8e49e9046676325d976377caabc237b8e3334373a
4e1f71388104a1c2
```

Reconstruct `Sig_structure` as `["Signature1",h'a2012804480001020304050607',h'',bstr(receipt)]`. The resulting 112 bytes are verified under the point above. Expect a one-bit change to the payload to fail verification. A second valid signature for the same effect can differ and must not cause a second posting. Use the HPKE RFC's Appendix A.3 known-answer vectors separately. No card compatibility follows from a software encoding check.
