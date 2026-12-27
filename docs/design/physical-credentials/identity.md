# Identity, disclosure and recovery

**Decision.** Keep one [personal record per PassBook account](person-profile.md). Request reusable fields from it with an explicit release policy. Keep the account directory private. Create an independent random subject per organization and mode, and a new random 128-bit handle per audience and issuance. Give each Java audience its own non-exportable key. The shared TrueTag retains one issuer-operated tag proof and receives different **service-side** aliases. Do not derive a public identifier from an email, UID, account ID or global certificate. Where a verifier needs no continuity, issue short-lived audience-specific claims without a stable customer number.

## Enrollment and proofing

| Assertion | Issuance evidence | Release rule |
| --- | --- | --- |
| Account control | Verified sign-in subject or email, plus fresh step-up for a sensitive change | Enough to manage low-risk linked passes. Never label it legal identity verification. |
| Organization relationship | Approved roster or contracted upstream system, verified administrator, issuer and end date | Present only to the designated program. A staff credential has its own purpose, audience and termination feed. |
| Verified identity | Document and source validation, applicant binding, proofing provider transaction reference, assurance policy, date and review status | An authorized issuer signs each approved claim. Preserve the verification result and minimal evidence reference instead of a document image by default. |
| Name and photo | A standing field grant can follow self-asserted edits immediately. Preserve any independent attestation only on the version it covers. | Display the name or fetch a short-lived authorized photo only on an eligible staffed screen. Avoid biometric templates. |
| Age threshold | Verified date or assertion from trusted issuer, jurisdiction, policy and civil-date rules | Release only an affirmative threshold result with its validity period, such as `age_over_21`, unless a separate purpose requires the date. |
| Dependent or guest | Issuer or guardian delegation, sponsor, permitted venues and limits | Distinct scoped right. No inherited household history or personal identity fields. |

Adapt proofing to relying-party risk using [NIST SP 800-63A-4](https://pages.nist.gov/800-63-4/sp800-63a/ial/) and federation controls in [SP 800-63C-4](https://pages.nist.gov/800-63-4/sp800-63c/Federation/). Record actual proofing, authenticator and federation assurance separately. No assurance level follows automatically from the chip.

1. The portal authenticates the account and presents the organization, purpose, requested fields, duration, audience and alternatives. Staff initiation creates a pending invitation. It cannot link an unrelated account.
2. The recovery service verifies control of the source pass, the proposed receiving account and carrier, and applicable proofing. Bind newly generated keys to the issuer and audience. Confirm the carrier with a one-time delivery code or attended handover, never a visible serial alone.
3. Create a scoped mapping and consent event, then let the issuer issue the minimum assertion. The tenant sees its subject and the legal identifiers it must already hold. Cross-organization recovery uses a separate restricted lookup, with purpose, attribution and rate limits.
4. A changed source invalidates its previous attestation. Propagate ordinary changes under standing terms. A dispute, withdrawal or invalid proof suspends affected disclosures and triggers scoped revocation. Expire local presentation grants at the shorter of claim validity, consent lifetime and policy horizon. Withdrawal cannot recall a previously disclosed name.

For example an age verifier asks only whether the visitor meets the threshold today in the specified jurisdiction. The issuer computes the answer from verified evidence using the applicable calendar rule, records which rule it used and creates a short-lived signed result. A qualified Java presentation binds that result to the reader challenge. With a TrueTag, require a separate proof from a holder key bound to the assertion. A cached negative result expires no later than the next eligibility boundary. Unknown evidence, clock or trust root means **unable to verify**, never a claim that someone is underage.

## On tap

A passive card lacks a display. A tap can exercise a pre-authorized, narrowly scoped disclosure such as a particular gym membership. Membership setup can establish a standing scope including photo changes and limited history. At an authorized desk, a fresh online TrueTag verdict can select this membership for a [staffed display](security.md). The photo updates immediately without new approval. It carries no automatic proof of legal identity. A separate membership, new audience or field outside those terms requires a separate user decision.

For an exact date of birth or other sensitive one-time claim, require fresh holder approval and [one online redemption](person-profile.md) for the named recipient and transaction. In its absence refuse or use an independent permitted check. Neither a reader-provided string nor an unconditional PIN entry proves informed consent.

For online verification the issuer resolves an authenticated audience handle to allowed fields. For disconnected verification the reader checks a signed, holder-bound assertion, issuer chain, audience, expiry, revocation snapshot, purpose and fresh proof. The consenting holder’s trusted client can pass a single-purpose short-lived opaque right reference to the verifier before the tap. Without a reference or a consented scoped index, require online authorization. Never preload an entire membership directory or raw proofing records to support one age decision. If the transaction needs both a claim and a membership, complete the claim separately and pass the transaction a short-lived eligibility decision tied to that request. Avoid correlating issuer handles in logs.

A linkable public UID, stable RF parameters, card application list, common certificate chain, timing pattern or unprotected PIV object can defeat pairwise privacy. Require random radio IDs and restricted application discovery where the product permits them, block raw identifier export through the bridge, keep signed responses confidential, and limit issuer access to one audience. A fixed-UID Basic card cannot meet an unlinkability requirement. A DESFire reader with a shared verification key is trusted within its application. A party operating several programs can still correlate behavior. Do not promise anonymity.

## Interoperability boundary

- [W3C Verifiable Credentials Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/) is a Recommendation describing issuers, holders and verifiers. Use supported credential and proof formats when exchanging with a partner. The data model alone supplies no trust list.
- [OpenID4VCI 1.0](https://openid.net/specs/openid-4-verifiable-credential-issuance-1_0-final.html) and [OpenID4VP 1.0](https://openid.net/specs/openid-4-verifiable-presentations-1_0-final.html) are final issuance and presentation protocols for compatible software wallets. Offer them through a companion client. A passive ISO-DEP application does not run an OAuth user journey.
- [RFC 9901](https://www.rfc-editor.org/rfc/rfc9901.html) specifies SD-JWT. It can reveal selected signed claims with key binding where required. It does not compute a new age predicate from a hidden date. Have the issuer include the predicate or use an accepted alternative proof scheme. Reuse of a signed credential can link presentations.
- [ISO/IEC 18013-5:2021](https://www.iso.org/standard/69084.html) defines a mobile driving licence application. Use an authorized mdoc verifier and the applicable issuer trust framework where accepted. A private card does not become a licence by reproducing fields. The proposed compact card profile is for contracted verifiers.

**External acceptance requires a relying-party decision.** Register the issuer, evidence sources, accepted assurance, namespace and certificate policies. Agree trust anchors, reader authentication, verification software, liability, revocation latency, identity disputes, redress and legal recognition. A government application additionally requires the responsible authority's issuance mandate, designated profile, accredited proofing, certification and operational audit. When these are absent the verifier may accept a private membership or reject the proof.

## Recovery and multiple devices

Require a second authenticator, recovery codes held separately or re-proofing appropriate to the highest requested action. High-risk account changes require independent notice, risk controls, a cooling period or attended review. Never use the missing card as the sole recovery dependency. Never auto-merge accounts with matching names or unverified addresses.

A person can replace a carrier while retaining their organization relationships. The recovery service discloses new enrollment requests only to participating issuers. Each issuer may demand fresh verification. Issue new keys, revoke prior handles and propagate loss to verifier bundles. Keep unaffected devices active under their own credentials. Unspent offline allocations on a missing carrier remain reserved until positive close or loss treatment. Revoke a lost signing certificate, keep validation evidence for earlier signatures, and generate a new key. [Lifecycle](enrollment.md) and [security](security.md) specify the corresponding transitions.
