# Enrollment, issuance and end of life

**Decision.** Begin with the account. A person can maintain a private profile without a card. A registered card adds an assignment and scoped pass bindings. Sharing personal information with an organization is a separate customer decision. Keep existing passes, Basic and prepared TrueTag stock usable independently of profile sharing.

[Java Card, DESFire EV3 and dual cards are on hold](hardware-hold.md). The factory, HSM, protected application and multi-component procedures below preserve the conditional design. They create no active dependency on an applet, issuer bureau, licensed SDK or contact reader.

## Proposed enrollment and sharing

| Customer or staff step | Authority and effect |
| --- | --- |
| Create or recover a personal account | Create or recover one [Person](person-profile.md) for that account. Keep the organization's holder, the purchaser, the actual beneficiary and any authorized representative distinct. A shared email, printed number, card presentation or scanner search cannot merge profiles. |
| Maintain personal details | In the private account, edit ordinary fields such as the photo and chosen name. A saved change is immediately available to authorized live readers. Earlier versions require history permission. The customer sets birth date once. Later changes require the separately authorized [administrator verification](document-check.md). No ID capture during ordinary enrollment. |
| Assign a registered card | Verify the current owner, stock and handover under the rules below. Commit the assignment generation and permitted pass bindings. A Basic identifier needs independent ownership evidence. A verified TrueTag proves a fresh dynamic read. Neither grants access to Person. No profile values, permission flags or decision history are written to the tag. |
| Join an organization | Resolve the current assignment and intended beneficiary. Issue or attach the eligible pass under that issuer. If joining requires a profile-derived check, keep that step pending until its prerequisite is satisfied. A benefit binding never implicitly subscribes the issuer to updates. |
| Add the issued pass | Open [addition requests](pass-sharing.md) privately for the verified beneficiary and show any first-scan requirement. Preserve the pass if the customer leaves. A pending required check restricts its named action only. An optional answer can be omitted. |
| Decide what to share | Under [My passes → Day pass → Sharing](pass-sharing.md), review requests and active permissions on that issued pass. Account also filters them by card. Show the recipient, purpose, exact [outputs](profile-catalog.md), duration and whether ongoing updates or history are included. Accept, Decline or withdraw under the [consent protocol](consent-protocol.md). The server rechecks pass, acting authority, beneficiary, request version and any presentation limit. A request for city alone cannot read the full address. |
| Complete at a venue | Offer [customer consent](customer-consent.md) on the existing upright Kiosk or on a Staff device facing normally or across the counter. Stop scanning before handover and clear the visit before the next guest. Where the terminal cannot authenticate the decision, finish on the customer's own signed-in device. Do not start a sharing flow for anonymous bearer stock. |

An earlier refusal remains in effect across rescans and alternative inputs for the same person and scope. Show only a neutral [desk referral](desktop.md). A permitted operator or [manager at the original device](on-device-manager.md) may record customer-supplied details for this organization and card assignment only, reset the check for one new customer decision, or apply an allowed person-specific exception. None of these changes Person, waives a mandatory check or grants access to the requested data. Store desk-supplied details separately with their source and retention limit. Keep them out of account prefill, tag images, other cards and subsequent assignments.

An interrupted request is unresolved until the service reports its outcome. Query by the same request ID. A confirmed assignment can survive a declined optional share. An accepted share cannot activate a failed assignment. On an offline terminal, suspend any new grant or dependent release. A later upload of a scan, claim or provisioning receipt must never create a permission.

## Reuse and extension

On [main](existing-system.md), preserve the following paths under `src/worker/modules/`.

| Current function | Reuse | Extend |
| --- | --- | --- |
| `scan/tags-inspect.ts:inspectTag`, `tags-bind.ts:bindOnScanner`, `nfc/enrollments.ts:requestEnrollment` | Inspect, preview warnings and required approval before committing. A remote scanner request lasts 90 seconds. | A new enrollment intent may target an authenticated holder phone, a named staff scanner or a bureau station. Retain separate initiator and operator. |
| `nfc/tag-jobs.ts:createTagJob`, `tag-jobs-actions.ts:{getTagJob,cancelTagJob,takeOverTagJob}`, `tag-job-start.ts:startJobTag` | A job owns the target, count and binding. The device supplies the read. Basic writes, spares and prepared SUN links remain there. | Reuse operator, progress, cancellation and audit concepts. Add a sibling personalization job with typed per-component steps. Do not append incompatible states to old enums. |
| `nfc/tag-writes.ts:startWrite`, `tag-write-commit.ts:completeWrite`, `program.ts:startProgram`, `tag-job-start.ts:startRekeyJob` | Keep the 120-second write hold separate from secure programming. Preserve proof of keying, recovery of a torn change, authorized transport and targeting of the original tag on rekey. | Add digest, step, epoch, selected application, current key version and observed result to the new job, without persisting session secrets. |
| `nfc/program-resume.ts:{probeProgram,reauthProgram,abortProgram}`, `program-prove.ts:verifyProof`, `program-commit.ts:resultProgram` | Require anchored read-back or a fresh proof before completion. | Extend proof types with issuer-verified job status, public-key possession, protected file digest and manifest component confirmation. |
| `nfc/tags-assign.ts:assignTag`, `tags-rebind.ts:changeBinding`, `tags-retire.ts:retireTags`, `lent-window.ts` | Existing tag assignment, time windows and retirement | New versioned bindings and independent carrier, component, credential and assignment states. No user-wide grant based solely on scanning a card. |

Use the existing `nfc_tag_jobs`, `nfc_tag_programs`, `nfc_tag_keying`, `nfc_tag_writes`, `tag_enrollments`, `nfc_tag_device_caps` and `tag_bindings` for their own workflows. The shared desk and native shell can display several job types, each with its own validator. On the supplied checkout some later paths do not exist. See the source comparison in [existing system](existing-system.md).

## Public stock and self-service

The proposed shared TrueTag uses an off-the-shelf blank NTAG 424 DNA. A PassBook inventory operator commissions it through the [restricted issuer job](public-supply.md). No application installation or bespoke bureau is involved. Keep existing organization-owned assignment and programming jobs intact.

1. **Commission shared blanks.** `nfc/program.ts:newHold` starts with factory credentials. The first transition to issuer custody requires a supervised, RF-isolated single-card fixture and a managed native host. Qualify USB PC/SC first. Keep the fixture off public networks and isolate its RF field from other devices. The host retains an authenticated connection to the private programmer through a restricted gateway. Stop on loss of that connection. No offline issuance, browser relay, consumer phone, APDU recording or diagnostic capture on this path.
2. **Release stock.** Bind the lot, station, operator, job and observed tag. Finish the [administrative proof and file checks](credential-profiles.md) before allowing a claim. Retain a protected recovery record and block assignment on any uncertain result. A phone able to read SUN has no authority to perform initial keying.
3. **Registered issue on a phone.** Use a fresh account login and independent handover evidence. Bind the presented fixed UID and fresh SUN proof to the reserved stock in the private verifier. Check single ownership and consume the claim once under the same assignment grant. Later issuer joins are authorized online. Neither step writes new tag data.

For [bearer issue](physical-identity.md), replace step 3 with release of one issuer-restricted pass after a verified handover. No person record or self-service claim. For a loan, record the accountable sponsor and return terms. The [physical card](card-art.md) may be preprinted or personalized. Personalization of the chip and printing the surface are independent jobs with a final check against the same assignment generation.

[Optional signed terms](offline-tags.md) require a distinct write authorization, complete file read-back and reader support. Activate no-roster signed terms only when the issuer accepts that signing itself commits the validity window. Otherwise require active-record confirmation. The following factory and HSM steps apply to products that need those privileges.

## Stock and custody

```mermaid
stateDiagram-v2
  [*] --> Ordered
  Ordered --> Received: lot and manifest checked
  Received --> Commissioning: custody recorded
  Commissioning --> Stock: all required proofs accepted
  Commissioning --> Quarantined: partial or inconsistent
  Quarantined --> Commissioning: authorized recovery
  Stock --> Claiming: one job reserves carrier
  Claiming --> Assigned: custody and carrier verified
  Assigned --> Active: required bindings enabled
  Active --> Suspended: incident or loss
  Suspended --> Active: authorized revalidation
  Active --> Returning: loan ends or bearer stock returned
  Active --> Retired: expired bearer issue closed and settled
  Returning --> Commissioning: keys erased and units settled
  Suspended --> Retired: replaced or destroyed
  Quarantined --> Retired: evidence unavailable
  Active --> Retired: end of service
  Retired --> [*]
```

1. **Order.** Approve a signed configuration and bill of materials, key control, lifecycle, sample transcript, source traceability, secure delivery, rejected-stock handling and permitted artwork. [Procurement](procurement.md) defines the evidence. A change in mask, antenna, middleware or applet version creates a new qualification lot.
2. **Receive.** Reconcile serial ranges, signed manifest, count, tamper evidence, lot and chain of custody. Generate opaque internal inventory IDs. Keep any manufacturer serial restricted. Verify authenticity evidence available on that product, plus proof of correct configuration. Sample destructive and nondestructive tests on segregated stock. Do not release unexplained overage, shortages or duplicated records.
3. **Commission.** Check Basic stock against the approved identifier and layout policy. For shared TrueTag follow the restricted keying job above. A one-use per-carrier claim credential is separate from service keys. The deferred smart-card design would use an isolated fixture under two-person issuance controls to load signed code, configure interfaces, change transport keys, initialize issuer domains, create reserved applications and pin the management identity. An HSM would verify custody receipts. That design requires management lockout, memory, contact and RF tests, interrupted job recovery and verified association of [dual components](dual-card.md).
4. **Store.** Stock has no live service grant, preloaded spendable amount, reusable activation URL or public person ID. Keep unopened inventory and activation material separately controlled. Inventory movements are individual or manifest-scoped audit events. Plain Basic stock has no chip-based claim proof.
5. **Release.** Reserve one carrier to an authenticated fulfillment, pickup or temporary-issue order. Send a separate single-use handover code or use attended verification. A printed serial can locate an order but cannot authorize a claim. Reconcile every discarded or returned item.

## Operation matrix

`C` indicates the chosen channel subject to capability checks, `Q` requires product or RF qualification, `R` relays an online protected operation and `—` means excluded. These are design assignments. No physical qualification is claimed. A reader column refers to its role in an authorized workflow. The reader itself has no customer decision authority.

| Operation | iPhone | Android | ACR1555U via approved host | Other RF PC/SC | Contact ID-1 | Required authority |
| --- | --- | --- | --- | --- | --- | --- |
| Inspect and assign existing Basic or prepared TrueTag | C | C | Q | Q | — | Paired staff, or scoped online user claim with extra handover evidence |
| NDEF write and read-back | Q | Q | Q | Q | — | Named write job, exact tag type and lock policy |
| Organization-owned 424 keying or rekey | R | R | R | R | — | Existing authorized transport and verified program support. Restrict initial keying to supervised stock. |
| Initial shared-stock 424 keying | — | — | Q | Q | — | Restricted issuer job, managed wired host, isolated fixture and release checks |
| Claim a commissioned shared TrueTag | Q | Q | Q | Q | — | Trusted evidence path, online verifier and private handover |
| Manage profile sharing | C | C | — | — | — | Authenticated account on phone or desktop. No card read or write required. |
| Add online-only pass or saved method | C | C | — | — | — | Account portal and hosted provider. No card write. |

### Conditional operations on hold

| Operation | iPhone | Android | ACR1555U via approved host | Other RF PC/SC | Contact ID-1 | Required authority |
| --- | --- | --- | --- | --- | --- | --- |
| Establish ISD and load CAP | — | — | — | — | C | Bureau and HSM, approved GP management and contact station |
| Initialize PICC, DAM or SAM | — | — | Q | Q | SAM fixture only | Bureau tooling, HSM and authorized chip management rights |
| Claim an installed Java credential | R | R | R | R | C | Authenticated holder or authorized issuer and trusted claim component |
| Issue audience key and grant | R | R | R | R | C | Issuer-authorized protected management session |
| Add or update native application | Q | Q | Q | Q | — | Issuer HSM relay or managed SAM under exact product policy |
| Allocate prepaid value | Q | Q | Q | Q | C | Financial issuer and assessed terminal or approved app with online HSM. No unreviewed relay. |
| PIV issuance, PIN reset or certificate update | — | — | — | — | C | Approved issuer station. Standard contactless VCI does not provide these administrative operations. A permitted change with a known PIN is different. |
| Disable, reclaim and destroy old keys | Q | Q | Q | Q | C | Issuer jobs. Absence of card allows logical revocation only. |

RF support never implies that a bridge forwards management APDUs. The proposed relay requires enforced sequencing, response verification and a proven transport budget. An unqualified phone can still initiate a request and identify a desk for completion. The SAM slot of the ACR1555U cannot take a customer's full-size contact card.

## Claim and add a service

Linking an online membership to an existing shared TrueTag ends with a verified tap and an authorized binding. It skips installation and writes. The diagram covers only the deferred protected personalization scenario with a key service. Approval here applies to the card job alone.

```mermaid
sequenceDiagram
  participant H as Holder or issuer clerk
  participant B as Broker
  participant K as Issuer HSM service
  participant N as Trusted native reader
  participant C as Installed credential
  H->>B: Authenticate, choose issuer and approve scope
  B->>B: Reserve inventory, binding and job revision
  B-->>N: Signed target and single-use job lease
  N->>C: Select authorized component
  N->>K: Relay initial card proof and job ID
  K->>B: Check job, actor, target and required permissions
  K->>C: Protected commands relayed by native host
  C-->>K: Key proof, staged digest and activation receipt
  K-->>B: Verified component outcome
  B->>B: Guarded activation and audit
  B-->>H: Active scope or specific incomplete step
```

**Holder phone.** Sign in with fresh authentication, scan the private fulfillment code, review who will recognize the card and select one pass or a named set of benefits. The code resolves a pending order. With Basic, require independent account and delivery evidence. With TrueTag verify a fresh SUN read. Neither UID nor possession of a found claim code authenticates the owner.

The helper displays “Hold card here”, then progress through verify, save and check. Keep private data off the staff display. On iPhone choose the exact eligible AIDs and use the [qualified Core NFC route](ios.md). On Android arm one [reader-mode operation](android.md). If the management channel cannot be completed during a hold, stop at a verified job boundary and prompt for a fresh tap. Do not repeat the write on an unknown result. For PC/SC use the [authenticated host](desktop.md), a selected slot and exclusive card lease.

**Issuer clerk.** An administrator targets a named scanner, issuer, pass, binding type and quantity. Pairing, live shift, scanner role, requester and acceptance checks apply independently. The holder proves account control or presents the approved guest handover. A manager authorizes reassignment or a wider scope. A receiving terminal confirms counts and stock identity. A switch of reader or actor cancels the old lease and requires explicit takeover with the latest digest. Staff cannot widen a pass-specific job.

### Deferred protected application study

The fresh authenticated job would select the preinstalled claim component without a public inventory directory. For Java use an issuer-only enrollment audience slot and pre-pinned attestation key or verified bureau key record. Budget one extra audience slot on unclaimed stock and reclaim it on handover or count it inside the chosen class. A signed holder enrollment or recovery request plus issuer authorization is required for all later administrations. For DESFire use the precreated issuer application and prove the scoped protected record.

**Protected update.** Prefer an issuer-owned remote secure-channel endpoint. The host authenticates to the service, checks the signed job, obtains a per-step relay authorization and transfers only its expected opaque APDUs to the selected application. The HSM-backed service validates the card's authenticated responses, secure messaging state and receipt before releasing the next instruction. Require end-to-end management integrity, confidentiality and response authentication. Never release long-lived issuer keys to the phone. Test the full multi-command sequence, fragment length, latency and re-entry with the exact domain. [A commercial configuration](https://docs.cryptnox.com/cryptnox-id-cli/v1.3/troubleshooting.html) documents specific secure channel limitations. A generic SCP03 checkbox does not qualify a mobile job.

For Java generate a fresh audience key and prove possession, sign the scoped credential, stage it under the target generation, verify and activate. For native DESFire allocate only under an issuer agreement and quota, authenticate the correct key set, write protected files, commit, read back and test the exact role. For dual cards require pre-established component association. An issuer can activate its component alone if the carrier was fully commissioned and the other component is independent. Never add a second chip to a carrier record based only on a second phone tap.

**Activation ordering.** Stage with no offline rights and keep scanners unaware of pending references. The issuer verifies component proof, rechecks the assignment and tenant epochs, then commits the binding in the authoritative database. Only after this decision issue usable offline grants. For a grant that itself activates on card, reserve the units first and block competing writers. If backend acknowledgment is missing the card may already control them. Use [exclusive allocation recovery](offline-architecture.md). No global atomic operation spans the three systems.

## Lifecycle decisions

| Trigger | Required sequence and result |
| --- | --- |
| Another pass in the same program | A user binding can let the card present it without a media write. Its profile decision starts empty. Do not reuse another pass's terms or the answers given for it. Issuing an offline right is a separate bounded job. |
| Another organization | Show its separate terms, create a new pairwise subject and issuer binding, and evaluate its own data request. Disclose no directory of existing organizations. The deferred card design also requires audience keys, space and controller checks. |
| Withdrawal or narrower scope | Stop future access and affected updates. Recheck pending requests and invalidate display authority. Keep unrelated benefits and independently authorized recipients intact. |
| Funding method | Use [hosted setup](payments.md) in the private account surface. Adding or changing one does not require rewriting the card. |
| Renewal or entitlement change | Publish new terms and validity under the current issuer. Increment selection revision. Reissue expiring grants before cutoff. Freeze and settle any affected exclusive state before replacing it. |
| Suspension or revocation | Suspend reversibly or revoke terminally at credential, binding, issuer or carrier scope. Increment deny series and invalidate outstanding intents. Push signed updates, record per-controller receipt and remaining exposure. Restore only after revalidation and a new generation when needed. |
| Remove an issuer | End its sharing and pending requests, remove local assignment details from active views and stop future updates. Settle leases, outstanding value and disputes, retire its keys and rights, delete its application only where independent, retain required evidence and erase private links when allowed. No bulk card format. |
| Bearer ticket | Issue one explicitly eligible unit with no owner or photo. Expire, redeem or revoke it without exposing other tickets. Require independent evidence and a new assignment to convert it. |
| Loan or temporary guest | Issue a separate time-bounded nonfinancial assignment or right with sponsor, return time and approved resources. Never lend the personal signing, recovery, staff login or payment key. Prefer dedicated loan stock. |
| Return | Stop access locally, close open visits and reconcile equipment, allocations and keys. Confirm erase, regenerate trust and prove clean stock in a controlled fixture. Retire non-erasable stock. |
| Transfer a pass | Use `holders/service-operations.ts:changeHolder` and `passes/credential-transfer.ts`. Fence the selected right and old evidence across every channel, then issue to the new subject. Existing customer, membership, payment, signing and holder delegations do not transfer. |
| Change carrier owner | End the old assignment's requests, local details and access before any new owner can present it. Do not transfer Person, history, exceptions or decisions. Recover the physical item. Disable all descendants, settle, erase and fully recommission with new identifiers. No administrative reassignment of an active personalized body. If irreversible correlation or unknown partner state remains, replace. |
| Lost or stolen | Accept authenticated report or emergency suspension, fan out to issuers, partner systems, payment express grants, CA and enrolled authenticator services. Stop local authorities as they acknowledge. Show residual offline windows and restricted funds. |
| Replace | Independently reverify the holder. Issue a fresh carrier and assignment. Keep pass permissions only within the same continuing beneficiary assignment and authorized channels. A named-card set needs a fresh inclusion. Keep the same Person, preserve prior refusals and never copy assignment-only details. Move eligible nonexclusive benefits under new generations. Keep unresolved prior allocations reserved. An absent card is not physically frozen until the issuer has authenticated proof. Preserve transfer tombstones, disable old auto-use and renew personal certificates and application keys separately where applicable. |
| Rotate or upgrade | Distribute trust first, stage signed successors, prove compatibility, freeze mutable work, collect receipts and re-personalize. Avoid destructive deletion until recoverability is established. Unsupported irreversible changes require replacement. |
| Retire and dispose | Reconcile policy, provider, signer and financial dependencies. Revoke, erase where supported, physically destroy chip and antenna under custody, record witnessed count and disposition. Retain minimal nonreusable tombstones. |

## Recovery decisions

Store one active job per targeted component with a monotonically increasing lease version. Each step has an operation ID, expected prior state, target state digest, generation, attempt history and protected proof reference. `pending → leased → staged → verified → activated → reconciled` is the normal path. `uncertain` and `quarantined` block reassignment. Cancellation relinquishes only steps proven not to have run.

- **RF loss after write.** Reauthenticate to the same component, query job status, compare observed key version, public point and image digest. If committed, finish the backend operation. If positively unchanged, retry the same step. On ambiguity, lock and escalate. Never alternate credentials blindly after a possible key change.
- **Only one dual component answers.** During manufacture quarantine the whole item. Match both proofs to the original fixture manifest before releasing it. During later isolated service maintenance, block the affected component, keep unrelated services only when association and common controller remain trusted.
- **Card ready, database commit failed.** Hold the staged component, allow only management recovery and resume under the current job owner. If a usable grant already exists, mark exposure active and deny competing allocations. If database active but expected card proof missing, suspend and resolve against the job journal.
- **No trusted recovery.** Fence the generation, account for possible offline use and replace. A factory reset never counts as evidence of settlement.
