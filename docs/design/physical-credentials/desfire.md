# Standalone MIFARE DESFire

**[On hold](hardware-hold.md).** A separate review would have to establish a need for native reader interoperability or protected local state beyond the [active tag options](public-supply.md). No application provisioning or purchase is planned.

**Reference layout.** The comparison assumes a genuine Type A DESFire EV3 **8K** PICC, AES-only applications, protected random identifier mode and an issuer-controlled management path. A 16K variant would require a larger measured need and confirmed supply. Likely applications for comparison include existing DESFire estates, lockers, transit products and managed terminals. The card works without Java Card. It can protect data, authenticate a reader and maintain transaction state. It cannot execute a custom eligibility engine, show consent, authenticate a human, sign arbitrary documents or synchronize a ledger by itself.

[ABC RFID ABC004035](https://www.abcrfid.com/product/13-56mhz-mifare-desfire-ev3-8k-blank-smart-rfid-nfc-card/) and [Shop NFC 471-1171](https://shopnfc.com/en/nfc-cards/471-1171-nfc-cards-nxp-mifare-desfire-ev3.html) listed 8K blanks. The [16K variant](https://shopnfc.com/en/nfc-cards/471-1172-nfc-cards-nxp-mifare-desfire-ev3.html) was out of stock on 26 December 2026. Unverified lot requirements include blank PICC control, rights to personalize and distribute, genuine memory and independent key rotation.

## Established capabilities

NXP's [short data sheet, §§2, 3, 6–10](https://www.nxp.com/docs/en/data-sheet/MF3D_H_X3_SDS.pdf) describes 2, 4, 8 and 16 kB, ISO 14443-4, native and ISO-wrapped commands, applications limited by memory, 32 files per application, six file types, up to 14 keys per application, rolling key sets, multiple access conditions, transaction MAC, anti-tear support, a timer and proximity check. Memory, application count and the cost of creating files must be measured on the exact configuration. [AN12752](https://www.nxp.com/docs/en/application-note/AN12752.pdf) compares generations and command support. EV1 has a 28-application limit and lacks the EV2 generation of delegated management, multiple access rights and transaction MAC. EV2 can be a contracted compatibility profile. Require EV3 for new stock to qualify timer behavior, management and the current product lifecycle. Check a successor against the same fixtures.

These are **vendor capabilities**. The following allocations, layouts, restrictions and workflows are **PassBook proposals**. [NXP support](https://community.nxp.com/t5/NFC/Trouble-reading-AES-encrypted-data-from-EV3-card/td-p/1843607) identifies restricted EV3 material. Qualify only operations covered by a lawfully available, supported implementation and conformance evidence for the delivered version. Prove access-condition encodings, secure messaging, key-set activation, transaction timers, Transaction MAC inputs and DAM before enabling each feature. If any dependency requires restricted documentation or terms outside the [public purchasing rules](public-supply.md), reserve the affected feature for an independently authorized deployment. A retail blank alone qualifies no service.

## Application and key plan

- Commission the PICC under issuer HSM control at a qualified PassBook station or an authorized bureau. Change transport keys and all enabled inherited defaults, require authenticated creation and deletion, restrict directory/configuration operations to authorized roles and disable unneeded legacy modes, external delegation and unrelated public NDEF applications. Require random ID for PassBook issuance. Assess fixed-ID compatibility separately for an existing operator. Block issuance on inconsistent settings.
- Allocate one application per independent issuer and trust domain. A second mutable product gets another application or uses the venue authority. A constrained issuer may share a PassBook-operated application only by agreeing to one key custodian, privacy boundary and revocation policy. Never issue one organization's key to another.
- Reserve native 24-bit AIDs centrally within the program and check partner conflicts. Lab issuer A uses `0x504201`, serialized `01 42 50` for the native command, ISO DF ID `4201`, optional ISO DF name `F050424B0201`. B and C use trailing `02` and `03` respectively in the human-readable AID and DF name, DF IDs `4202` and `4203`. Allocate production names and identifiers with the scheme operator. PICC selection `000000` is for management only. No enumeration during service.
- Use EV2 secure messaging with AES-128 keys and `AuthenticateEV2First`. Use `AuthenticateEV2NonFirst` only where the command sequence preserves the necessary authenticated context. Require full protected traffic for data and application writes. Follow the specified protection for selection, authentication, transaction controls and special files. Fail the session on status, context or response authentication mismatch.
- With a random RF ID, start with an application-specific discovery key K1 available only inside authorized SAMs or an HSM. Read a protected random 16-byte per-application seed from file 00. Derive the unique role key inside the secure module using [AN10922 AES diversification](https://www.nxp.com/docs/en/application-note/AN10922.pdf) with separate roots per tenant, mode, application, role and generation. The seed is public to that discovery group, unique across issuers and insufficient to derive any key alone. Never derive the discovery key from information that itself requires the key to read. A shared discovery group can track participants in its application. Bound it geographically or by program, restrict its functions and plan rekey on compromise.

| Slot | Authority | Provisioning rule |
| --- | --- | --- |
| PICC master | Issuer inventory and application allocation | Unique per carrier, HSM only. Resolve under controlled inventory custody, outside a field reader. |
| K0 | Application key and configuration administration | Issuer HSM, diversified and recoverable under dual control |
| K1 | Open the protected seed file only | Discovery group, no right to terms or value |
| K2 | Inspect scoped facts | Read-only verifier. Do not grant a Value file right just to display a balance. |
| K3 | Issue, renew, disable, checkpoint | Issuer service, no routine terminal access |
| K4 | Consume a unit and append evidence | Restricted terminal SAM role, provision separately from inspection |
| K5 | Load and reconcile units | Issuer-controlled authenticated terminal or HSM. Separate authorization for every load. |
| TMAC | Verify committed transaction evidence | Dedicated per-application transaction MAC key, backend custody. Separate from the file's access settings. |

Stage new role roots and version identifiers in a second supported key set, distribute verifier support before activating the set, verify with both old and new readers, then retire the old generation. Check supported number and size of sets per build, up to 16 in the EV2/EV3 family. Account for version wrap in the backend epoch. For a lost K1 or a role with no safe transition, deny the affected generation and re-personalize at a station. Never leave an unversioned fallback.

[AN12113 §§3.1–3.3](https://www.nxp.com/docs/en/application-note/AN12113.pdf) describes multiple access conditions and OTA constraints. [SAM AV3](https://www.nxp.com/docs/en/data-sheet/MF4SAM3X_S.pdf) is the preferred local crypto boundary. A SAM does not automatically limit the business commands an authenticated host can request. Qualify host binding, allowed operations, counters and audit, or restrict terminals to supervised low-value use. An ordinary disconnected phone without a qualified key boundary cannot serve as an EV3 verifier.

## Native file profile 1

All numbers below are hex file IDs. Provision only files 00–02 for read-only access. For a mutable product add 03–05 and 07. File 06 is optional. Use native file numbers after application selection. No general ISO read aliases. C denotes the change-settings role, always K0. Deny unused rights. “Read” and “write” in this table are required effective privileges. The issuer must compile and test the actual multiple access-condition sets.

| File | Type and logical size | Required access and behavior |
| --- | --- | --- |
| 00 | Standard, 16 B seed | Full. K1 read, issuer initialization then write disabled. Standard writes take effect immediately, so keep outside mutable transactions. |
| 01 | Backup, 64 B current header | Full. K2/K3/K4/K5 read, K3 write. Update with 02 in one commit. |
| 02 | Backup, `48 × N` B rights directory | Full. Same as 01. Only the first `count` records are active. Clear removed records. |
| 03 | Value, signed 32-bit native units | Full. Min 0, max 10 for rental example, initial 10. LimitedCredit and any free GetValue disabled. K4 GetValue/Debit, K5 administrative credit. Never give the inspector an implicit debit right. |
| 04 | Backup, 32 B last mutable action | Full. K3/K4/K5 read, K4 and K5 update for permitted transactions. |
| 05 | Linear records, 8 × 64 B | Full. K3/K4/K5 read, K4/K5 append, issuer checkpoint and clear under controlled re-authentication. Refuse when full. |
| 06 | Cyclic records, 4 × 32 B | Optional protected convenience history of file 04. Old records can wrap. Never proof of unposted value. |
| 07 | Transaction MAC, native size and settings | MACed transaction protocol. Require authenticated counter and MAC evidence at commit, authorized verification and reader identity binding where supported. Require vendor-specified file access configuration. |

**Release condition.** Compile the Value rights using the documented Debit-only-with-GetValue combination for K4 and the credit-capable read/write right for K5. Some rights imply multiple commands. Prove the complete truth table on production silicon, including credit, limited credit, clearing, record updates, backup writes and changing access rights. If append cannot be separated from clear/update at native level, require that policy inside an independently controlled secure terminal. If a terminal could erase required evidence or create units outside policy, disable offline mutable use there. DESFire does not enforce the relationship between a debit, a reason, a record and a commercial sale. Restrict this design to service units with a named loss owner. A financial or partner transit product requires its own assessed scheme.

**Record layout.** Application bytes below are network order. Native command parameters including AID, offset, length and Value operands follow NXP serialization. Use unsigned fields unless specified, raw 16-byte UUIDs for examples, Unix seconds with exclusive end, zero reserved bits and rejection of unknown major versions, lengths or effects.

| File and offsets | Representation |
| --- | --- |
| 01 | 0 version u8, 1 state u8 (1 active, 2 suspended), 2 flags u16 (bit 0 mutable), 4 generation u32, 8 scoped credential 16, 24 audience 16, 40 start u32, 44 end u32, 48 policy version u32, 52 count u16, 54 reserved u16, 56 reserved 8 |
| 02 per slot | 0 right 16, 16 resource 16, 32 start u32, 36 end u32, 40 generation u32, 44 product u16, 46 action u8 (1 verify, 2 consume), 47 flags u8 (bit 0 points to 03). At most one right points to 03. |
| 04 and 06 | 0 transaction 16, 16 effect sequence u32, 20 generation u32, 24 resulting units u32, 28 product u16, 30 action u8, 31 reserved u8 |
| 05 per record | 0 transaction 16, 16 credential 16, 32 generation u32, 36 effect sequence u32, 40 units u32, 44 resulting units u32, 48 reader time u32, 52 product u16, 54 action u8 (2 consume, 3 load), 55 reserved u8, 56 operator-scoped reader handle 8 |

Effect sequence counts this product's changes, independent of the chip transaction counter. Never wrap. The handle maps to an authenticated device in the signed reader journal. It does not replace the vendor's CommitReaderID parameter.

Synthetic file 01, one file 02 slot and a file 05 record, respectively. The dates run from 1 January to 1 February 2027 UTC. Product 12 consumes one unit, leaving nine at effect sequence seven. This is a record encoding fixture without any purported NXP cryptogram.

```text
0101000100000003019d6567202071238000000000000002019d65672020712380000000000000046b36ec806b5fcb000000001b000100000000000000000000
019d6567202071238000000000000005019d65672020712380000000000000066b36ec806b5fcb0000000003000c0201
019d6567202071238000000000000007019d6567202071238000000000000002000000030000000700000001000000096b36ee10000c02001112131415161718
```

## Native transaction

1. Pin the route, select and authenticate. On a qualified standalone card one wrapped native selection is `90 5A 00 00 03 01 42 50 00` with expected `91 00`. Success establishes routing only. For a [combined card](dual-card.md), use its qualified recipe. Reauthenticate after reset or reselection. A continuation frame belongs only to the current exchange.
2. Read the header and needed rights under secure messaging. Check scope, generation, policy, issuer status, time and deny list. For read-only access the controller records its own decision. Consider a vendor-qualified proximity check plus transaction timer on high-risk paths. Neither proves user presence or a wall-clock date.
3. For a consumption, verify K4 permissions, journal the specific intent durably, read the value, recent action and uncheckpointed records. A matching transaction returns its original result. Conflicting content freezes the case. Verify the signed expected generation and pre-sequence. Require a free record and sufficient units. Only one active terminal exchange per card.
4. Stage Debit (`DC`), WriteData on 04, WriteRecord (`8B`) on 05 and optional 06. Bind the reader using CommitReaderID (`C8`) when the configured TMAC policy requires it, then CommitTransaction (`C7`) requesting the configured evidence. Use the vendor's required order and secure messaging. AbortTransaction (`A7`) on known pre-commit failure while still connected. Treat an uncertain final response as pending.
5. Verify the protected commit response, persist resulting units, counter, MAC, reader identity proof and the exact canonical command inputs needed for issuer verification. A backend HSM checks the transaction MAC and counter continuity on upload. The [DESFire Light example](https://www.nxp.com/docs/en/application-note/AN12343.pdf) illustrates the concept only. Obtain actual vectors for EV3. Never synthesize a missing prior MAC from the most recent one.
6. On loss, authenticate again and consult the original journal, current value, 04, 05 and last accessible transaction evidence. A matching committed record prevents another debit. Release service only if the required evidence level is met. If a later commit superseded the recoverable proof, hold for reconciliation. Absence alone after a clear or generation change proves nothing. Retry only if the same pre-state and a proved abort are established. Otherwise stop. A K5 load follows the same durable protocol, with a separately funded authorization.
7. Clear the linear log only at an issuer checkpoint that has verified all records, terminal journals and counter gaps through a high-water mark. Fence the application against concurrent use, verify the final balance, retain 04 and advance the checkpoint in a guarded maintenance transaction. A lost checkpoint response calls for authenticated read-back. Preserve the closed generation for duplicate detection.

The native anti-tear mechanism protects participating files within the documented commit boundary. EV3 also describes access across two native applications. PassBook confines each effect to one application. It makes no cross-environment or external inventory guarantee. See [offline handling](offline-architecture.md).

## Space, management and end of life

These byte budgets are planning estimates. Any future provisioning would require a measured free-space report. Allow 512 per application for metadata and key sets, 16 for the seed, reserve twice the backup payload, and reserve 512 globally. A read-only application costs `656 + 96N`. A mutable one adds 64 for backed 04, 1,024 for a conservative double allowance for 05 and 128 for Value/TMAC internals. Total `1,872 + 96N` excluding 06. Optional 06 adds a budgeted 256. The vendor can allocate space differently.

| Load | Calculation including global reserve | Decision |
| --- | --- | --- |
| Small, one access application, 2 rights | 512 + 848 = 1,360 | 2 kB only after measurement. No mutable product assumed. |
| Medium, two read-only and one mutable, 4 rights each | 512 + 2 × 1,040 + 2,256 = 4,848 | Reference load for 8K. Verify actual spare space. |
| Large, four read-only and two mutable, 8 rights each | 512 + 4 × 1,424 + 2 × 2,640 = 11,488 | Exceeds 8K. Require a qualified 16K lot or move services to separate authority. |
| Excess, six mutable with 8 rights each | 512 + 6 × 2,640 = 16,352 | Reject on 16 kB. Require at least 15% nominal spare after measured setup. |

Use actual FreeMemory and repeat after full journal, rekey, deletion and recreation. Reject incompatible quotas before granting rights. Pre-create authorized applications under issuer custody. For independent partners requiring delegation, qualify issuer-authorized DAM slots with a named operator, allocated AID, quota, lifecycle and exit agreement. Require the supplier's DAM key transition procedure, issuer control of creation authorization, tested resize/reuse and deletion, and no unapproved factory management path. Without delegation rights keep creation with the issuer. Revoke a partner through its own controller, invalidate its generation, settle unposted units, then remove that application under an authorized maintenance job. Never format a shared card to remove one tenant.
