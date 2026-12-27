# Programmable card specification

**[On hold](hardware-hold.md).** This specification estimates the cost in memory, operations and reader support of hosting one [presentation package](applet-architecture.md) on the [publicly listed J3R180](https://dangerousthings.com/products/j3r180). No applet build or card purchase is planned. Existing Basic and TrueTag reads require none of these commands.

**Comparison profile.** The bounded profile includes independent issuer slots and offline service receipts. It excludes a purse, partner applets and native DESFire dependencies. [Larger configurations](silicon.md) can add a separately authorized purse. The protocol below is proposed PassBook functionality. ISO selection, GlobalPlatform management and cryptographic envelopes use specified standards. No stock card is claimed to implement these commands or to have passed qualification.

## Persistent allocation

This is a **logical** map of bounded Java objects. It is not a physical flash address map. All counts and overheads are engineering reservations to validate with an instrumented issuer build.

| Area | Bytes | Contents |
| --- | --- | --- |
| Core | 65,536 | 36 KiB presentation CAP, 16 KiB reviewed encoding/crypto support beyond the OS, 4 KiB domain/registry overhead, 4 KiB directory and global configuration, 4 KiB inactive staging and recovery |
| Audience slot | 2,048 | Two 384-byte credential images, two 256-byte public trust sets, two 256-byte opaque key object budgets, 128-byte slot header and 128 bytes of index/VM allowance |
| Offline right | 640 | Two 256-byte issuer-signed images, two 32-byte mutable records, 64 bytes of indexing/VM allowance |
| Exclusive service slot | 2,048 extra | Eight 256-byte unacknowledged receipt entries for one mutating audience, shared across its rights |
| Optional purse | 32,768 | 20 KiB CAP, 4 KiB domain and key objects, 4 KiB allocation, policy and counters, 16 × 256-byte durable receipts |
| Expansion | 65,536 | Leave free after provisioning for upgrades and migration. Budget additional applets separately. |

Each 256-byte trust set holds three P-256 public points for issuer updates, reader permits and synchronization checkpoints. Reserve 65 + 8 + 4 + 1 bytes per point for point, key ID, epoch and usage, leaving 22 bytes for headers. Store encoded public points and budget transient verification objects separately. The applet verifies the issuer authorization of the exact installed image and the permit or checkpoint under the corresponding role. Readers independently verify credential, grant and revocation signatures against their scoped trust bundles. The management service verifies these before authorizing the image. The purse reserves its own two 256-byte trust sets inside its 4 KiB policy area and follows the same rotation rules. A separate signing certificate chain and FIDO store are **excluded**. If a partner needs 48 KiB plus a retained 64 KiB upgrade reserve, obtain more net memory or reduce the issued footprint. Measure the complete key object, including provider overhead beyond the scalar.

| Allocation profile | Audiences / rights / service journals | Purse | Occupied / with expansion |
| --- | --- | --- | --- |
| Small | 4 / 8 / 1 | No | 79 / 143 KiB |
| Bounded J3R180 candidate | 8 / 16 / 2 | No | 94 / 158 KiB |
| Medium, conditional | 12 / 32 / 4 | Yes | 148 / 212 KiB |
| Large, conditional | 24 / 48 / 8 | Yes | 190 / 254 KiB |
| Excess demand | 32 / 96 / 12 | Yes | 244 / 308 KiB. Does not fit a 256 KiB guarantee. |

**Fit calculation.** `65,536 + 8 × 2,048 + 16 × 640 + 2 × 2,048 = 96,256 B` occupied. Adding the 65,536 B reserve gives **161,792 B**. Against the supplier's advertised 167,736 B available, the planned margin is 5,944 B. The two journals serve at most two mutable audiences with eight unacknowledged entries each. The sixteen rights form one pool across the eight audiences. They do not cap the person's online passes. Assign journal capacity before issuing exclusive rights. Further mutations need separate authority or must wait for settlement and reassignment.

**If the study reopens.** Measure the complete installed load with key rotation, all trust sets, both journals full and staging in use. Preserve the reserve and meet the same transient, commit, secure channel and privacy tests as on the larger build. If a different CAP, domain configuration or library consumes the margin, recalculate and requalify an explicit smaller profile or reject the build. Never reclaim reserve for ordinary issuance. The [public supply evidence](public-supply.md) establishes developer access only. Production requires proven issuance rights and key control independent of private services.

Provision a bounded pool for the chosen class. Avoid frequent on-card allocation, compaction or reliance on garbage collection. Index by authenticated issuer, mode and audience, then right ID. Store offsets in separate bounded arrays to stay within the target VM's array/index limits. Equalize missing-audience errors and restrict lookup attempts. Catalog and closed historical rights remain server-side. At capacity, report which optional grants could be removed, settle or transfer exclusive units first and obtain user approval. Offer an online-only reference, second carrier or larger approved class. Never silently evict an active, unsynchronized or mandated credential.

### Layout inside the pool

| Structure | Proposed fields, byte offsets inclusive |
| --- | --- |
| 128-byte slot | 0 format, 1 lifecycle, 2 active image, 3 flags, 4–19 organization, 20–35 audience, 36–51 credential ID, 52–67 handle, 68–71 generation, 72–75 trust epoch, 76–79 minimum policy, 80–83 state counter, 84–87 acknowledged counter, 88–89 directory start, 90–91 entry count, 92 mode, 93 active key, 94–95 certificate length, 96–127 image digest |
| 32-byte right state | 0–15 right ID, 16–19 grant generation, 20–23 remaining units, 24–27 last slot counter, 28 active image, 29 status, 30–31 signed length |
| 256-byte journal entry | 0 version, 1 operation, 2–3 payload length, 4–7 generation, 8–11 counter, 12–27 transaction ID, 28–59 effect digest, 60–183 canonical receipt payload and zero padding, 184–199 merchant or operator, 200–215 reader, 216–247 consent digest, 248–251 reserved, 252–255 format flags. Re-sign from committed bytes on recovery. |
| 128-byte purse head inside its allocation area | 0 version, 1 state, 2–4 currency, 5–7 reserved, 8–23 allocation, 24–39 merchant program, 40–43 generation, 44–47 ceiling, 48–51 remaining, 52–55 counter, 56–59 acknowledged, 60–63 per-debit cap, 64–95 policy digest, 96–127 last effect digest |

All fixed integers are unsigned big-endian here, with the smaller financial cap specified in [card data formats](card-data-formats.md). Reserved bits are zero. A grant's signature authorizes its initial state. Subsequent mutable state is confined to the applet and tied to the grant generation. A signed upload acknowledgement can advance a contiguous high-water mark but can never increase remaining units.

Target 4,096 application-usable transient bytes for a single selected applet. Reserve 1,536 for input, 1,536 for response, 512 for transcript and parser bookkeeping, and 512 for local work. Require additional vendor space for APDU buffers, key objects, stack, signature verification, HPKE and SCP03. Measure these simultaneously. If cryptographic working memory consumes the 4 KiB, increase the required memory. Use transient deselect-cleared data, invalidate on any failed authentication or reselection, and reject concurrent logical channels. No durable write for a normal presentation.

## Short-APDU transport

The base profile uses contact T=1 and contactless T=CL. A command uses a single short `Lc` and optional `Le=00` for up to 256 response bytes. No ISO chaining, extended APDU or Type 4 NDEF dependency. The applet must loop over incoming APDU chunks. See [Oracle's APDU guidance](https://docs.oracle.com/cd/E59935_01/prognotes/apdu_parsing_with_the_javacard.framework.apdu_class.htm).

| CLA INS | Meaning | Body and result before secure messaging |
| --- | --- | --- |
| `00 A4` | SELECT | P1 04, P2 0C, full AID. Success is 9000. Qualification includes OS preselection and FCI-returning variants. |
| `80 10` | BEGIN | P1/P2 zero. Body `minMajor,maxMajor,suiteMask,flags`, four bytes. Result `major,minor,suite,maxChunk,maxTotalBE16,cardNonce[16]`. No card-specific identifier. |
| `80 20` | OPEN / PRESENT | Framed `open` authenticates the reader and purpose. Return sealed presentation to its ephemeral key. This command never mutates a right. |
| `80 22` | CONSUME | Presentation application only. Framed encrypted signed service effect with expected generation and counter. Return sealed signed receipt. |
| `80 24` | DEBIT | Purse only. Same outer grammar, one currency and allocation. Persist before reporting success. |
| `80 26` | STATUS | Authenticated recovery request for a transaction. Return the previous signed receipt, authenticated absence or an indeterminate retired history result. |
| `80 28` | ACK | An encrypted issuer-signed acknowledgement of a contiguous range. Clear eligible journal entries lazily. |
| `80 2A` | READ RECEIPT | Encrypted issuer recovery by stream and counter, one effect per response. |
| `80 2C` | RIGHTS | One encrypted, signed `query` in a verified presentation or consumption session. Return the encrypted `selectionBody` with proof of the requested set. No effect or counter increment. |
| `80 30` | NEXT | P1 zero, P2 next response fragment number, no body and `Le=00`. Return exactly that fragment. |
| `80 32` | CANCEL | P1/P2 zero, no data. Destroy transient state. Cannot reverse a committed operation. |
| `80 40 / 42` | GENERATE / INSTALL | Logical application commands under authenticated management. Generate an inactive key and return its public point and proof. Install an issuer-approved credential or grant image. |
| `80 44 / 46` | ACTIVATE / DISABLE | Commit a verified staged image by operation ID or stop an audience. A separate freeze of a purse must return its final state. |
| `80 48 / 4A` | RETIRE / READ JOB | Erase a disabled, settled slot or return authenticated management status and image digest. |
| `80 4C / 4E` | ALLOCATE / FREEZE | Purse only under management. Install a new exclusively reserved allocation into an empty settled purse, or freeze it and prove final counters and remaining amount. No general-purpose credit command. An issuer-signed cancellation on the exact target advances the persistent allocation generation floor, invalidates pending sessions and returns signed proof. If already active, FREEZE and reconcile first. |

Apply only the commands for the installed application. The bounded build exposes no purse AID. Its presentation instance rejects DEBIT, ALLOCATE, FREEZE and any purse role. The purse state, transitions and example below specify the optional larger build only. No unsupported operation triggers a different funding source.

For management, CLA is the logical value before the approved GP wrapper applies its secure-messaging bits. The associated Security Domain must expose authenticated security level and authorization to the selected applet on this OS. Card Manager LOAD, INSTALL, SELECTABLE, PUT KEY and DELETE are GlobalPlatform operations outside these instructions. The device never synthesizes them from web content.

**Framing.** Commands other than SELECT, BEGIN, NEXT and CANCEL have `P1` FIRST 0x80 and LAST 0x40, other bits zero. `P2` is the zero-based fragment index. Data is `totalBE16 || offsetBE16 || fragment`. Both sizes and offsets count logical payload bytes. Maximum 192 fragment bytes, 1,536 total, eight fragments. Use full 192-byte fragments except the final one. `Lc` includes the four-byte header. Authenticate the full object before acting. Intermediate success returns empty 9000. The final command returns the first framed reply with the same length and offset fields plus 9000. NEXT retrieves successive response chunks until the exact total. No interleaving or resumption at an unverified offset. Unknown CLA, version, order, offset, extra data, too-small transport or missing final bytes cancel assembly. If secure messaging reduces capacity below this profile, do not claim support.

**Negotiation example.** Private presentation instance, version 1 only, suite bit 0, no optional flags. The sample nonce is a fixture. Output begins with the chosen major, minor, suite 1, chunk length 192 and maximum 0x0600.

```text
C 00 A4 04 0C 06 F0 50 42 4B 01 01
R 90 00
C 80 10 00 00 04 01 01 01 00 00
R 01 00 01 C0 06 00 00 01 02 03 04 05 06 07 08 09 0A 0B 0C 0D 0E 0F 90 00
C 80 20 80 00 C4 02 9E 00 00 [192 bytes] 00
R 90 00
C 80 20 00 01 C4 02 9E 00 C0 [192 bytes] 00
R 90 00
C 80 20 00 02 C4 02 9E 01 80 [192 bytes] 00
R 90 00
C 80 20 40 03 62 02 9E 02 40 [94 bytes] 00
R 02 BF 00 00 [192 bytes] 90 00
C 80 30 00 01 00
R 02 BF 00 C0 [192 bytes] 90 00
```

Two more NEXT calls at indices 02 and 03 finish this 703-byte example response, the last returning 127 data bytes plus frame and status. Nine exchanges total. With one-byte masks and small counters, four-byte unsigned time values, a six-byte AID and an empty list of requested right IDs, the signed reader permit occupies 338 bytes, the signed request 325. Outer framing inside OPEN adds seven, totaling 670. The matching response uses 338 + 275 + 9 bytes of encoded plaintext and 81 bytes of HPKE overhead. These are synthetic encoding lengths. `9000` on a fragment is transport success only. Before emitting an approval verify the complete object and decision.

| Status | Application handling |
| --- | --- |
| `6700`, `6A86`, `6A80` | Wrong length, parameter or encoding. Drop partial data. |
| `6982` | Missing or invalid security state, unknown audience or forbidden role. No distinguishing subject probe. |
| `6985` | Stale version, incompatible intent, authority or use condition. Refresh the authorized state. |
| `6A82`, `6D00`, `6E00` | Application absent at SELECT, instruction unsupported or class unsupported. Only a qualified clean absence at discovery permits another permitted route. |
| `6A84` | Provisioning space or journal exhausted. Synchronize or reprovision. No overwrite. |
| `6581`, `6F00`, lost response | Memory failure, unexpected execution or transport uncertainty. After possible write, reconcile by transaction ID. No weaker retry. |

## Session and update rules

```mermaid
stateDiagram-v2
  [*] --> Selected
  Selected --> Challenged: BEGIN
  Challenged --> Authenticated: reader permit and signed request
  Authenticated --> Presented: sealed card proof
  Presented --> Rights: optional sealed choice
  Rights --> [*]: read only
  Rights --> Committed: consume bound rights
  Presented --> Committed: authorized purse debit
  Presented --> Recovered: status lookup
  Committed --> Recovered: receipt
  Recovered --> [*]
  Presented --> [*]: read only
  Challenged --> [*]: failure or RF loss
  Committed --> [*]: RF loss preserves journal
```

The reader service validates the signed intent before BEGIN. It signs an OPEN request for the intended operation. A presentation-only session cannot debit. The card validates the issuer permit, audience, operator key, transcript, operation bit, minimum epochs, fresh challenge and one active session. The authorized verifier validates issuer credentials, expiry, denial list, signed proof, right set, exact request digest and response freshness. A passive card cannot establish wall time without an independently trusted time source. It checks generation floors and hard limits. The operator owns the residual risk from an authorized but stale reader. Private disclosures and high-risk writes require live verification or approved controller time and policy enforcement.

A debit or consume session may issue only one matching mutation. CONSUME requires a verified RIGHTS exchange for the exact target set in this session. Bind the instruction to the retained selection, counter and generations. The card never accepts a different target even when both are valid. Bind the authoritative intent's approved service semantics to that mutation through the reader's signed instruction. For a changed choice, obtain fresh authority and proof. STATUS uses a fresh request with `op=3` and a signed encrypted `[1,requestDigest,originalTransactionId,effectDigest]`. Check the same audience and recovery privilege. Return the signed original receipt if retained. Otherwise return a fresh signed status `[1,requestDigest,transactionId,generation,currentCounter,acknowledgedCounter,code]` with code 0 for provable absence in complete retained history or 1 for indeterminate. Anything beyond that history requires server reconciliation. A caller with no original transaction ID needs an issuer-assisted recovery.

**Synchronization (op 5).** The issuer authorizes a recovery station for one audience and stream. All requests are signed, encrypted and bound to `requestDigest`. Use READ RECEIPT `[1,requestDigest,streamId,generation,counter]`. A zero selector returns signed bounds `[1,requestDigest,streamId,generation,acknowledged,current]`. For a retained positive counter return a sealed signed `[1,requestDigest,streamId,generation,counter,bstr(signedReceipt),merchantOrOperatorId,readerId,consentDigest]`. Reconstruct the effect using the previous counter, verify the stored effect digest and investigate any missing approval or delivery record. A gap within retained bounds stops the stream. A retired counter requires the server journal. At import the issuer signs the reusable checkpoint `[1,streamId,generation,throughCounter,authorityId]` with its dedicated synchronization key. On a later tap the authorized station signs `[1,requestDigest,bstr(signedCheckpoint)]` and seals that ACK to the fresh card key. The card checks both signatures and the session binding, advances only the matching stream and returns fresh signed bounds. An identical checkpoint is idempotent. A terminal without synchronization authority can carry the checkpoint to an authorized station only. Require the correct authority, a monotonic range no greater than committed and a fully posted prefix. A disconnected reader cannot invent an acknowledgment. Receipt retrieval does not itself remove anything.

DISABLE freezes a service slot before reassignment. FREEZE stops a purse. Both preserve authorized status and synchronization and return a signed statement of job, stream, generation, last and acknowledged counters, journal digest and frozen state digest. Obtain signed pages of final right IDs and counts using READ JOB with a page number and the same digest, or the single frozen purse balance. Recompute the complete digest before releasing a residual. Only RETIRE after settlement can remove these records. No repeated DISABLE or FREEZE can change the result.

## Management transactions

The selected applet accepts management messages only in an authorized protected session with its own domain. The credential issuer signs the command as a Sign1 using the issuer update role. The carrier service authorizes the exact job and target through the domain. Authenticate the complete response using the domain channel, including its response MAC. The service signs a durable statement of the verified response for the issuer. Do not represent this service statement as an on-card signature. Require an independent fresh challenge to the new on-card key before activation. The following [CBOR](card-data-formats.md) arrays are the inner wire profile.

```text
manage = [1, ins, jobId, operationId, environmentRef, audienceId,
          expectedRevision, expectedGeneration, newGeneration, body]
managed = [1, ins, jobId, operationId, environmentRef, audienceId,
           revision, generation, state, observedDigest, result]
```

INS uses the byte value shown in hexadecimal below. Use 16-byte IDs and unsigned 32-bit generations and revisions. The broker resolves a random per-audience `environmentRef` to the commissioned target and applet instance. Check it against the authorized physical target on every reconnect. A different issuer gets a different reference. States are 0 vacant, 1 staged, 2 active, 3 frozen, 4 retired. A staged successor does not change the current image's eligibility. Report both active and pending versions on status. For image operations `observedDigest` is SHA-256 of the exact stored image bytes. For all other steps hash the CBOR result bytes. An empty result is `[]`. A standalone signed result is a byte string containing the entire tagged Sign1 object.

| INS | Command body | Result and conditions |
| --- | --- | --- |
| `40` | `[bank,role,-9,challenge]` | Choose inactive bank 0 or 1. Role 1 presentation or 3 purse. Return `[point,bstr(proof)]` with the new key's Sign1 over `[1,jobId,operationId,environmentRef,audienceId,newGeneration,challenge,point]`. The 16-byte challenge is fresh. No private key material leaves. |
| `42` | `[kind,index,bstr(image)]` | Stage and read back one verified image. Kind 0 trust, 1 signed credential, 2 signed right. Index is the target slot or right pool index, u16. Return `[kind,index,length]` and the hash of the exact image bytes. Validate issuer, purpose, audience, key binding and bounds. |
| `44` | `[kind,index,imageDigest,expectedCounter]` | Check the staged digest, active counter and target again. Activate only the identified image. For a credential bind its bank using the signed public point. Return `[kind,index,activeBank]`. |
| `46`, `4E` | `[streamId,reason]` | Freeze service or purse. Use a u16 program reason. Return the on-card Sign1 over `[1,jobId,operationId,streamId,generation,last,acknowledged,journalDigest,stateDigest]`. |
| `48` | `[streamId,stateDigest,closureId]` | Retire only after the issuer attests settlement and all local counters are acknowledged. Block use first. Report retired after verified erasure. Keep the revision and generation floor. |
| `4A` | `[priorOperationId,page]` | Page 0 returns `[lastOperationId,lastRequestDigest,activeDigest,pendingDigest,pendingGeneration,pages]`. Use empty byte strings for absent images. Positive pages return signed frozen inventory as described below. Never consume a revision. |
| `4C` | `[0,allocationId,programId,currency,ceiling,debitCap,policyDigest,authorityId]` | The signed command is the allocation grant. The online HSM enforces issue and session expiry. Expiry alone never releases the reserve. Only a settled, empty purse with a matching staged credential and strictly newer generation can install it. Atomically start the new stream, remaining = ceiling, counter = 0. Return the signed initial purse state. |
| `4C` | `[1,allocationId,authorityId]` | Cancel undelivered grant. If the target is empty and generation has not been installed, raise the persistent floor through that generation and return signed `[1,jobId,allocationId,authorityId,floor]`. An installed allocation requires FREEZE. |

**Trust bootstrap.** INSTALL the initial issuer trust set into a vacant reserved slot under the card issuer's authenticated domain. Its manifest binds the approved organization, audience, mode, physical target, trust digest and issuer key fingerprint to this holder's authorization. The service independently validates the issuer and signed job against its enrollment record. The applet checks the initial update signature against that authorized pin. A self-selected key is insufficient. For rotation the old update key authorizes the new set and the issuer proves control of the new key before activation. Losing the old key requires the separately governed recovery or replacement process. The 256-byte trust image uses version, mode, organization ID and policy floor in its first 22 bytes, then the three fixed point, selector, epoch and role tuples in update, reader, checkpoint order with role values 1–3.

**Freshness.** Serialize management per application instance. Each managed slot has a private revision in its index. It increments with every accepted mutating step for that slot and survives slot reuse. READ JOB never discloses the activity of other slots. A repeated last operation ID with the identical payload digest returns the recorded outcome without advancing. Different bytes under the same ID, an old revision or a mismatched target fail. Recover unknown results by READ JOB against the same target and the issuer's [step history](database.md). Do not authorize the next mutating step before preserving the previous proof. The recovery area holds the most recent transition until durably acknowledged by the managing service. Reserve two 1,024-byte banks for the request digest, descriptor and bounded result, up to eight 128-byte frozen service summaries and 1,024 bytes for control and staging. The excess-demand example could hold only eight concurrent closures, so it would need to close the others sequentially or add storage. The purse keeps its own summaries. Recover older completed operations from the issuer journal. Use an inactive buffer and atomically switch a descriptor of at most 64 bytes, including the revision. Include the descriptor in the atomicity tests. Exhaustion stops writes. For staging, the active generation stays unchanged. `newGeneration` names the intended successor. Use the current generation for an in-place operation. A new exclusive right in the same generation needs a fresh never-used ID and reserved units. Keep exhausted records until stream closure. A replacement cannot reinitialize a live counter.

**Closure.** Freeze the net state and journal bounds before signing. Hash the ordered concatenation of retained fixed-width journal entries at that instant. Keep this digest through synchronization. For a service, sort `[rightId,remaining]` pairs by right ID. Partition into pages of 16, with a shorter final page when needed. Hash the deterministic CBOR array of those page arrays, streaming the hash across the entire inventory. For no rights use an empty array. Return individual pages in a Sign1 over `[1,jobId,streamId,generation,stateDigest,page,pages,pairs]`. For a purse hash the frozen `purseState` from the [presentation grammar](card-data-formats.md) and return that original state as a single signed page. The closure digest is immutable even after further ACKs. Check all pages, including an authenticated zero page count for an empty inventory, and require a matching digest before releasing an allocation.

**Closure vector.** For `i` from 0 to 16 inclusive, encode `i` as a 16-byte big-endian synthetic right ID and set remaining to `4294967295 − i`. Pages of 16 and 1 pairs give a 394-byte outer array and SHA-256 `3fac162c8bdc03c9254bb72550bbd8b812fa99b5aa2d2f592459404bf85ec1ad`. This checks serialization at a page boundary in software or a larger build. The bounded profile rejects a seventeenth live right.

**Allocation example.** A reserved empty purse at revision 40, settled generation 2, already has a commissioned trust set. GENERATE the new key under a unique operation ID, preserving generation 2 and advancing revision to 41. Prove possession. INSTALL a kind 1 credential for generation 3, now at revision 42. Against revision 42 send ALLOCATE for generation 3, currency `USD`, ceiling 3,000 and per-sale cap 1,500. This instruction activates that staged credential and its balance together at revision 43. No separate ACTIVATE can make it spendable. After a lost reply, READ JOB at the same target must show the accepted operation and digest or prove that the earlier revision remains. A new card or a changed allocation is never the recovery path for that attempt.

## Atomicity and tears

- Generate and verify a replacement key and stage images in inactive space. Update a small directory pointer and generation inside one Java Card transaction. Losing power during staging leaves the live image unchanged. Never use a non-atomic copy to overwrite live state.
- Validate the input and all expected counters, check journal space and reserve output buffers before `JCSystem.beginTransaction`. Update the counter, one head or up to two right states and one journal entry. The largest planned mutation is 128 + 64 + 256 = 448 logical bytes before transaction metadata. Require 512 net bytes on this operation and a measured raw buffer of at least 1 KiB. Fail a device that cannot meet the test using its actual objects.
- Make `commitTransaction` the linearization point. Before it, a tear restores the previous state. After it, the receipt payload exists even if signing or transmission failed. Regenerate evidence from committed fields using the same retained key. A repeat of an identical effect returns the same semantic result. Counter mismatch or changed body never executes. If the original receipt has been acknowledged and evicted, the authoritative journal supplies it.
- Never persist a session key or a prepared debit that can later be replayed out of context. Stop on a full ring, an exhausted counter, unsupported algorithm or inconsistent head. Do not rotate away a key backing unsettled receipts. See [Oracle runtime chapters 7 and 9](https://docs.oracle.com/cd/E59935_01/JCCRE.pdf) for transaction and optional algorithm behavior.

The proposed P-256 profile requires proof of an approved implementation on this exact card, including point validation, transient key generation, AES-GCM, HMAC/HKDF and adequate randomness. API presence is insufficient. Measure power, memory and write endurance with the production package mix. No experimental software fallback may weaken confidentiality.
