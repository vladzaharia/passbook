# Personal signing and service authentication

**Recommendation.** Offer a separately issued, dual-interface private PIV-compatible signer with a licensed applet and a supported certificate authority (CA). Use it for documents and exceptional approvals. Default to WebAuthn through the identity provider for account authentication. A person can link these credentials to one account while maintaining independent keys and revocation.

A card without a trusted display cannot prove what the user saw. The product therefore needs a trusted signing client under the user's control. A staff scanner, merchant POS or public kiosk cannot act as that client. For high-consequence operations requiring independent confirmation of the bytes, use an independently verified display and approval path or decline the operation.

## Privacy determines the form factor

[SP 800-73-5 Part 1 Table 2](https://csrc.nist.gov/pubs/sp/800/73/pt1/5/final) permits contactless reading of the PIV cardholder unique identifier (CHUID) and the card-authentication certificate without prior pairing. These can link visits even with a random RF UID. A reader outside PassBook can select a public AID. PIV secure messaging on the signing operation cannot prevent that disclosure.

| Choice | When to use it | Cost and failure boundary |
| --- | --- | --- |
| Separate PIV-compatible card or token | Default for external certificates, desktop interoperability and optional [VCI](piv-vci.md) | Another item to carry. Never present it as the rink, gym or transit credential. |
| PIV on the everyday card, contact only | Optional if policy and actual hardware **disable PIV selection on RF**, including after resets or updates | Gives up direct NFC signing. Requalify middleware, privacy and isolation with every co-resident applet. |
| PIV always discoverable on the everyday card | Reject for a general multi-organization product | A pairing code protects several certificate objects but leaves other correlators accessible. Separate it even when PassBook software never probes PIV. |
| Custom signing applet | Only for a controlled private ecosystem requiring strong reader authorization or a restricted approval format unavailable from licensed providers | Separate package, CAP, AID, security domain, key ACL, PIN counter and evaluation. Requires client middleware and verifier distribution. A standards-shaped signature alone does not establish PIV interoperability. |
| First-party presentation key or FIDO credential as document signer | Reject | Different consent, identity disclosure, certificate policy, key usage and signed inputs. |

A normal admission transaction cannot activate a signing intent, obtain certificate data, trigger PIN entry or call a generic sign function. If the platform auto-selects PIV, terminate or reselect only the intended admission application under the ordinary reader policy, without reading PIV objects. No PIV middleware on common-use admission stations. A shared issuance workstation isolates its signing reader from the scanner process, OS auto-login and unrelated applications.

## Who attests to what

- The registration authority verifies the person at the level required by the relying party. It records the proofing method, evidence reference, consent, audience, expiry and reviewer. Card possession, payment, membership and verified email are insufficient for a verified civil name.
- The CA issues a certificate under an agreed policy after proofing and proof of possession. Minimize subject fields and extensions. Avoid account UUIDs, membership identifiers, photographs, birth dates, email and employee numbers unless required. A single public certificate is correlatable wherever disclosed. For incompatible audiences use separate credentials or a different, pairwise identity proof.
- The token protects the private key. A signed certificate request demonstrates possession. Hardware origin needs issuer-witnessed generation or verifiable attestation bound to the requested public key, approved firmware and policy. For example, [Yubico PIV attestation](https://developers.yubico.com/PIV/Introduction/PIV_attestation.html) is vendor-specific. Verify its chain and origin claim, and isolate device identifiers. Do not presume another applet supports it.
- Each verifier controls its accepted trust anchors, assurance, purpose, allowed algorithms, validation time and revocation policy. A private CA works for consenting tenants with an authenticated trust-list deployment. Membership in a government trust framework requires its proofing, issuer oversight, technical profiles, validation and a relying-party agreement. [PIV-I](https://www.idmanagement.gov/university/pivi/) has its own federal PKI requirements. A private PIV-compatible card confers no government status.

## Enrollment, renewal and loss

1. Require a fresh same-user strong session, verified proofing, informed disclosure and the chosen CA policy. Bind a one-use enrollment request to the intended user, token instance, key role, relying scope, policy revision, expiry and fresh challenge. Reserve the token under dual-control issuance authority. Keep issuer administration secrets off the user's device.
2. At an approved **contact** station, the issuer card-management system configures pairing, an individual PIN and a separate unblock process. Generate the non-exportable P-384 digital signature key in `9C` on the secure controller. Require fresh cardholder verification for every use. Generate an independent `9A` authentication key only where needed. Omit key-management `9D` unless a separately planned encryption service requires it. Record an attested or witnessed public-key fingerprint.
3. Build a [PKCS#10 request](https://www.rfc-editor.org/rfc/rfc2986.html) under the issuer profile. The holder authorizes its proof of possession. Bind the enrollment challenge in the approved CA transaction. Check subject, public key, certificate policy, serial, key usage, extended usage if present and lifetime against the request. Reject a mismatched certificate. Use a document-specific signing profile agreed with the CA. No CA signing, TLS server or decryption rights on `9C`.
4. The issuer installs the leaf in `5FC10A`, makes intermediates available and provisions secure messaging credentials if selected. Read back the certificate and perform a fresh challenge with the intended key on every promised interface. Activate only after verification. On lost acknowledgement, compare actual public key and issuer records before any retry. Quarantine unknown key origin. Never automatically regenerate over an active key.
5. Renew before expiry. Recheck proofing, consent, firmware and issuer policy. Prefer a new key. A PIV application has a single active `9C` slot. For continuity use separate stock and atomically switch the accepted key generation in PassBook, then retire the old one. For an in-place rekey schedule downtime. Retain old public certificates, signed artifacts and validation evidence as required. The old private signing key is irrecoverable by design.
6. On loss, disable local trust and pending requests immediately, submit CA revocation with reason and time, propagate deny lists and notify the user independently. Verify revocation publication. Recover the account through an independent bound factor or re-proofing, issue a new key and require reenrollment. Never escrow or clone signing keys. Investigate signatures near the compromise time independently of card replacement. Apply [NIST SP 800-63B-4 lifecycle guidance](https://pages.nist.gov/800-63-4/sp800-63b.html).

## A user signs a PDF

The rink sends a rental waiver. The signing client fetches the final document, identifies the requester and the recipient, shows every page and identifies the certificate and attributes to be disclosed. The user explicitly chooses **Sign**. An existing waiver, accepted terms flag or tap for equipment cannot imply signing consent.

1. Freeze the exact PDF revision and validate structural constraints and prior signatures. Reject ambiguous parsing, prohibited edits, active content, hidden revisions or external content the viewer cannot render faithfully. Use the same bytes for preview and signing. Prepare the final signature field, revision and `/Contents` reservation once. The `/ByteRange` covers the entire revision except that reservation. Freeze all appearance and date fields.
2. Use [ETSI EN 319 142-1 V1.3.1](https://www.etsi.org/deliver/etsi_en/319100_319199/31914201/01.03.01_60/en_31914201v010301p.pdf) baseline PAdES with `/SubFilter /ETSI.CAdES.detached`. Set the PDF `/M` claimed time. Omit the CMS `signing-time` attribute. Compute the document digest over the byte ranges. The digest is the `message-digest` attribute in CMS, alongside `content-type=id-data` and [SigningCertificateV2](https://www.rfc-editor.org/rfc/rfc5035.html) identifying the leaf.
3. Encode the signed attributes once. Sign the digest of their DER `SET OF` encoding, including the set tag and length per [RFC 5652 §5.4](https://www.rfc-editor.org/rfc/rfc5652.html#section-5.4). The embedded context-specific `[0]` tag is excluded from this calculation. The P-384 PIV operation receives a 48-byte SHA-384 digest. An adapter that hashes internally receives the attributes themselves. A digest of the PDF alone would sign the wrong input.
4. Verify the card result locally. Assemble detached CMS with issuer intermediates, fill the reserved space and validate the complete PDF through a second implementation. On overflow regenerate the document revision and obtain **fresh approval**. Preserve prior revisions. Release or upload only the checked output, with a durably recorded request reference and consent receipt.
5. Prefer PAdES B-T with a trusted [RFC 3161](https://www.rfc-editor.org/rfc/rfc3161.html) timestamp. For enduring records add certificate and status data for B-LT, then document timestamps and scheduled archival renewal for B-LTA. Validate timestamp authority trust separately. [European Commission DSS](https://ec.europa.eu/digital-building-blocks/DSS/webapp-demo/doc/dss-documentation.html) is a reference for external signing and validation. Use a maintained local library or contracted service under data-processing terms. Never upload user documents to a public demonstration site.

### Personal phone

Start in the portal and hand off a short-lived, single-use reference to the dedicated native signer. Authenticate the app and user separately. The reference carries no document or authority by itself. The client retrieves the signed request, verifies audience and revision, renders and computes locally. After review the user holds the card to the phone, completes [pairing and fresh PIN](piv-vci.md) and waits for verified completion. Pre-fetch the expected leaf and policy when possible. If certificate review needs the card first, use two taps with a second certificate check. A contact-only card needs qualified contact hardware. On timeout cancel the channel. Never bypass cardholder verification with a device unlock.

### Desktop

Use a signed companion or integrated document application. Acquire the correct token by key role and expected certificate fingerprint. Windows can use CNG with the approved minidriver, macOS a CryptoTokenKit-backed identity, and Linux or a compatible PDF application a PKCS#11 provider over PC/SC. Test whether each provider enforces fresh verification, handles PIN cancellation, supports the chosen curve and selects `9C`. Disable automatic certificate selection and inherited consent.

For [PKCS#11](https://docs.oasis-open.org/pkcs11/pkcs11-spec/v3.1/os/pkcs11-spec-v3.1-os.html) honor `CKA_ALWAYS_AUTHENTICATE` and context-specific authentication where exposed. `CKM_ECDSA` consumes a digest and returns fixed-width `r || s` (96 bytes for P-384). Convert once to strictly parsed ASN.1 DER for CMS. PIV's native `GENERAL AUTHENTICATE` already returns DER. A hash-and-sign provider must never be fed a pre-hash as if it were the document. The web origin gets a completion receipt, never a general-purpose signing handle.

## Structured approvals and login

For an exceptional, auditable instruction use detached CMS over one deterministically encoded [CBOR](https://www.rfc-editor.org/rfc/rfc8949.html#section-4.2) document. This keeps the certificate policy and independent verifier from the PDF flow while removing the PDF container. The card signs the CMS signed attributes. An ordinary authenticated UI approval can remain an existing workflow without PKI.

Synthetic diagnostic notation for a single decision over an equipment agreement follows. Numeric labels are local to this version. Times are integer milliseconds. UUIDs are synthetic. Digests and nonce are fixture values.

```text
{
  1: "passbook.approval.v1",
  2: "https://passbook.mobile",
  3: "01900000-0000-7000-8000-00000000000a",
  4: "01900000-0000-7000-8000-00000000000b",
  5: "rental.accept",
  6: "locker-17",
  7: 4,
  8: h'000102030405060708090a0b0c0d0e0f',
  9: 1790000000000,
  10: 1790000300000,
  11: h'000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f'
}
```

Bind version, audience, organization, request ID, action, resource, resource version, nonce, issue and expiry times and SHA-256 of the exact terms. The server pins user, credential generation, policy and expected leaf to this request. Derive the displayed decision from decoded fields and the matching terms, reject unknown labels and non-canonical bytes, and consume once against current state and authority. A second submission of the same result returns the same receipt. Changed intent needs a different request. A signed statement cannot itself grant an unauthorized action or a bank authorization.

For account login use a separately enrolled, certified FIDO2 authenticator and [WebAuthn](https://www.w3.org/TR/webauthn-3/). At the relying party verify origin, RP ID, fresh challenge, credential binding, signature, presence and required user verification. Bind another recovery factor independently. If an enterprise service already trusts the CA, use its PIV `9A` client-certificate flow, such as [mutual TLS](https://www.rfc-editor.org/rfc/rfc8446.html), then federate the result through the IdP. Neither a FIDO assertion nor a successful `9A` authentication is a signed document.

## Repository and transaction boundary

**Existing on both inspected trees.** `src/worker/modules/identities/resolver.ts:createIdentityResolver` and `src/passkit/sign/index.ts:signPass` serve pass issuance with Apple material. `signing_identities`, `auth_identities` and personal certificates have different subjects. `src/web/portal/approval-page.tsx:ApprovalPage` displays scanner override receipts. `src/shared/contracts/reader-bridge.ts:ReaderIntent` and `isApduAllowed` mediate reader actions. Keep their purpose unchanged.

**Proposed.** Integrate `src/web/portal/account-page.tsx` with new certificate and signing views via `src/web/portal/api.ts`. Mount `src/worker/modules/certificates/routes.ts` in `src/worker/app-routes-tenant.ts` before the general `/api/v1/me` mount. Use `src/shared/contracts/certificates.ts`, `service.ts` and `repo.ts`. Require `src/worker/platform/auth.ts:requireStrictSession`, CSRF and a fresh, same-user IdP step-up using `auth/oidc-handlers.ts` and `auth/step-up.ts`. The ordinary `me/routes.ts` holder guard admits email links. Do not rely on it for key enrollment or release. No scanner, tenant API key or delegated admin may impersonate the signer.

| Operation | Durable decision |
| --- | --- |
| `/api/v1/me/certificates` | `personal_certificates` stores issuer, unique issuer/serial, role, generation, fingerprint, user, expiry, encrypted certificate reference and lifecycle. No raw private key, PIN, PUK or pairing code. |
| `/api/v1/me/signing-requests` | `signing_requests` pins one immutable request, optional org scope, key generation, exact bytes or sealed reference, audience, challenge, policy, expiry and state. The signer verifies an issuer-authenticated manifest before display. |
| Completion | `signature_receipts` uniquely references the request with artifact digest, validation state and evidence pointer. In one guarded D1 batch recheck account, key, request and org authority, apply any approved local effect, consume the request and audit. Stage encrypted objects separately and expire orphaned uploads. |
| CA, revocation or timestamp call | Record durable intent, use provider idempotency and retrieve status on uncertain outcomes. No distributed transaction. Queue retries of publication or delivery only. Never retry the user's signing operation in a job. |

Minimize evidence. Default to local document custody. If server verification needs exact content, require explicit transfer consent and process under the named recipient's encrypted storage and retention policy. If bytes stay private, return a local signature without asserting that the server validated the document. Keep proofing evidence, full certificates, document digests and identity-bearing metadata out of general logs and webhooks.

## Offline and independent validation

Offline creation is possible with a trusted client, enrolled card, cached policy, applicable trust chains and a reliable clock. Produce a B-B signature and encrypted local journal. When status is stale, allow local draft signing only if policy permits unresolved status. Block release and dependent actions until status is checked. A later timestamp proves existence by that later instant. It cannot establish an earlier signing time or repair a revoked key. Decline time-critical signing that requires fresh online evidence. Keep offline structured decisions pending until timely server acceptance against the original nonce and state.

If the card response was lost the card may have signed without the client obtaining the result. Terminate the session and require new consent. If the response was journaled but upload acknowledgement was lost, query by request ID and resubmit only the identical signed artifact. Quarantine inconsistent duplicates.

An independent verifier must reconstruct the signed revision, check permitted subsequent changes, verify content and attribute digests and signature, then evaluate the [X.509 path](https://www.rfc-editor.org/rfc/rfc5280.html), key usage, policies, time, [OCSP](https://www.rfc-editor.org/rfc/rfc6960.html) or CRL evidence and timestamps under its own trust store. Report integrity, signer trust, status freshness and allowed changes separately. Use [ETSI EN 319 102-1](https://www.etsi.org/deliver/etsi_en/319100_319199/31910201/01.04.01_60/en_31910201v010401p.pdf) outcomes, including indeterminate. Retain the signed bytes, chain and evidence so verification need not call PassBook.

If Acrobat does not trust the CA, a correct cryptographic signature can still show an unknown identity. Distribute trust anchors through managed channels to known relying parties or contract with an issuer recognized by the target application, such as one covered by [Adobe trust lists](https://helpx.adobe.com/acrobat/desktop/e-sign-documents/manage-trusted-identities-and-trust-lists/trust-services.html). Never prompt a recipient to trust an embedded root automatically.

Before launch have counsel review document class, notice, consent, attribution, retention and exceptions under [US E-SIGN](https://uscode.house.gov/us/usc/t15/chapter96.html) and applicable local law such as [Washington RCW 1.80](https://app.leg.wa.gov/rcw/default.aspx?cite=1.80&full=true). EU qualified signing requires the appropriate qualified certificate, qualified signing device and trust-service arrangement under [eIDAS Articles 3, 25 and 28–32](https://eur-lex.europa.eu/eli/reg/2014/910). Neither applet compatibility nor PDF conformance confers that status.
