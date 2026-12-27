# Personal details and field requests

**Account → Personal details** is the home for a person's reusable information. A holder can fill it once, update it, see who uses it and inspect previous versions. A participating organization chooses outputs from a published list and explains the use. PassBook reads the source through the [account's private record](person-profile.md). The physical tag and the organization's pass personalization stay small.

![The Account screen shows Alex's current and prior portraits, name, contact information and a locked date of birth. A primary card and two smaller rows sit beside the profile. A day pass asks for three fields.](consent/profile.png)

The Account proof groups the [pass requests](pass-sharing.md) separately from card inventory. A customer can open the same request from the pass or select one card to filter the list. Keep the existing email, sign-in, sessions, badges and privacy sections. 4821 is a short, non-unique card label shown to the holder and the assisting desk so that both can confirm which card they are discussing. Keep a personal nickname private. The issuer receives its own scoped record reference. A number on the screen is never sufficient to retrieve a profile.

## What goes in Person

Use typed, independently versioned facts within one account. Each fact has a current value or explicit absence, writer, origin, time of change, verification and history policy. Keep related endpoints, media, evidence, guardians and organization links behind this boundary. Offer a unified editor, a choice of contact or address where multiple exist, and a list of uses. Avoid an unrestricted profile JSON field, a common public directory and a second copy per pass.

| Account section | Source and edit rules | A recipient may request |
| --- | --- | --- |
| Names | Full personal name as entered. Preserve spelling, order, spacing, script and mononyms. Optional structured parts are independently entered. Preferred name and display name are separate. A proofed name is a claim on an exact revision. | `display_name`, `full_name`, `given_name` or `family_name`. Do not split an unstructured name. A legal name check must specify proof. |
| Photo | One active private portrait, older revisions with retention limits, an optional proof linked to one revision. No automatic face recognition. | `portrait` for a staffed check. Separate flags for history, print, redistribution or an encrypted offline copy. |
| Birth and age | One civil date, optional. Owner may enter it once. Designated PassBook administrators can correct it with [evidence](document-check.md). Derived answers read the same version. | `age_at_least_18`, `age_at_least_21`, `age_range`, `age` or `birth_date`. Exactly one per purpose. |
| Contact | Named email and phone endpoints, verification method and freshness, holder-selected use. Unverified contact and verified reachability are different facts. | `email`, `phone` or a private contact relay, each separately. A receipt address gives no marketing permission. |
| Address book | A home or mailing address with a stable internal entry ID and component revisions. Let a user name another address. Explicitly select the entry. | One of `city`, `region`, `postal_code`, `country`, `address`, or an approved yes/no residency check. Only the last requires policy-specific evidence. |
| Preferences | Preferred language, optional pronouns, communication preference and time zone. Sensitive preferences default private. | `language`, `pronouns` or `time_zone` when justified. Do not send a person's full notification configuration. |
| Verified facts | References to authorities and claims, covered revision, verification time, validity, dispute status and correction path. Never keep the document just to calculate age. | A narrow result such as student status, discounted-fare eligibility or staff qualification for that verifier. Exclude raw evidence and internal confidence scores. |
| Relationships | Links to an authorized guardian, emergency contact or dependent subject where justified. An emergency contact is another person's data. | A purpose-limited emergency contact procedure with separate authority and expiry. Never include dependents in a member's ordinary projection. |
| Cards and sharing | Issued pass and beneficiary, card assignment periods, card labels, requests, decisions, last accesses and [desk records](staff-exceptions.md) for that account. | No general release. Only the requesting organization can query its own effective, scoped check result. |

Keep organization-owned roles, balances, locker numbers, seat assignments, guest quotas and factual attendance in their original domains. Surface them in the account through their own authorized readers. Login secrets, biometrics, health records, raw document scans, tax identifiers, payment provider secrets and private keys have no generic field code. An issuer cannot add them through a custom field named “Notes”.

Add a reusable field through a reviewed registry entry with a label and translation, schema, allowed sources, update restrictions, derivations, purpose list, disclosure unit, smallest output, retention and applicable proof policy. A local questionnaire answer stays in the program until there is a legitimate reusable fact and explicit adoption by the owner. Do not copy a staff-entered card fact to the shared profile.

## Ask for the smallest answer

| Customer label | Example output | Boundaries |
| --- | --- | --- |
| Full name | `Alex Rivera` | One string as shown in the preview. No aliases or earlier names. |
| 21 or older | `true` | Inclusive. A negative or missing proof prevents the assertion. The outside response is “Eligibility not established”. |
| Age range | `25–34` | One interval in the published scheme. No exact age or birth date. |
| Age | `31` | Completed years on the applicable local date. Excludes date and next birthday. |
| Date of birth | `1995-09-16` | Separate high-sensitivity request with fresh private authorization and documented necessity. |
| Email | `alex@example.test` | Only the chosen endpoint. Never return other addresses or a login-provider identifier. |
| City only | `Seattle` | Locality string alone. No region, postal code, country, address identifier or coordinates. |
| Address | `124 Example St, Seattle, WA 98101, US` | One selected full postal address. Omit the recipient's name unless separately granted. |
| Photo | A short-lived image response | Current image only unless the grant explicitly names prior photos. Strip metadata and limit dimensions. |

Values are synthetic. The [OpenID Connect address claim](https://openid.net/specs/openid-connect-core-1_0-final.html#AddressClaim) provides a useful vocabulary for the separate address components. A city-only formatter reads `locality`, never `formatted`. Missing locality yields “Unavailable”. Delegating redaction to the reader after returning the whole address would release it.

1. **Choose the check.** A bar needing a minimum age asks for an inclusive threshold. An age-priced program needing a bracket asks for the published interval. A date is exceptional. A locality discount should prefer a residency result if city alone is unnecessary.
2. **Pin the source and purpose.** Bind the selected address or contact, relationship, trusted date policy, recipient, audience, allowed output and transformations. Do not let the reader supply a historical evaluation date or choose a new threshold on each request. Block combined outputs that reconstruct a more sensitive fact.
3. **Compute in the trusted service.** Determine the civil date at the approved site using a versioned time-zone and jurisdiction rule. Subtract birth year, then subtract one if the policy birthday has not arrived. Use an approved leap-day rule for February 29. Missing jurisdiction or disputed evidence fails a proof requirement. The example interval table is under 18, 18–24, 25–34, 35–44, 45–54, 55–64, 65 or older. Restrict minor presentations and guardian decisions separately.
4. **Constrain observation.** Return only the approved output, assurance category and a fixed short validity bucket. Never return a change timestamp, next birthday or a source revision to that audience. At an ambiguous date boundary refresh online. Do not let a combined API of threshold queries, historical comparisons and change notifications become a date lookup.
5. **Check on reuse.** A change that leaves the released answer unchanged must not signal a private edit. A change invalidating the proof stops reliance immediately. Do not extend an age-related offline assertion across a relevant date boundary.

The derivation and minimization approach follows [NIST SP 800-63C-4, attribute bundles and derived attributes](https://pages.nist.gov/800-63-4/sp800-63c/Federation/) and its [privacy considerations](https://pages.nist.gov/800-63-4/sp800-63c/privacy/). These are design references. They grant no certification or outside acceptance.
## Data and acceptance rules

Use the same owner session and version checks as [the profile API](person-profile.md). This is a proposed type sketch for `src/shared/contracts/person-profile.ts`. The private fields are never the scanner's response type.

```ts
type ProfileFact<T> = {
  revision: number
  value: T | null
  source: 'holder' | 'issuer' | 'verifier'
  assurance: 'self' | 'endpoint' | 'verified'
  edit: 'owner' | 'owner_once' | 'verified_correction' | 'issuer'
  validUntil: number | null
}
type Address = {
  lines: string[]
  locality?: string
  region?: string
  postalCode?: string
  country: string
}
type PersonDetails = {
  displayName: ProfileFact<string>
  fullName: ProfileFact<string>
  birthDate: ProfileFact<string>
  portrait: ProfileFact<{ mediaId: string }>
  contacts: ProfileFact<{ kind: 'email' | 'phone', endpointId: string }>[]
  addresses: ProfileFact<{ addressId: string, address: Address }>[]
}
```

- Extend `person_fields` with a stable slot for a collection item. For singleton fields the only slot is `primary`, enforced by a check. Preserve the singleton constraint using `UNIQUE(person_id,field,slot)`. Parent the version by field ID and revision. Keep the birth-date lock on the singleton after removal. No alternate spelling or collection path can create a second date.
- Reuse `migrations/0001_platform.sql:user_emails`. It is keyed by normalized email. Bind the opaque endpoint reference to that exact owner and verification event. `src/worker/modules/me/service-account.ts:listMyEmails`, `addMyEmail`, `removeMyEmail` and `makeMyEmailPrimary` remain the endpoint authority. Add an opaque lifecycle key in a private mapping. Revoke the mapping on removal, re-verification or owner change. Primary login changes do not re-target existing grants. Add equivalent phone verification separately, with reuse, removal and recovery controls.
- Load `people`, `person_fields` and `person_field_versions` behind `modules/people/repo-profile.ts`. Resolve the output in `modules/people/project-field.ts` under the [disclosure grant](consent-protocol.md). Prefer the smallest result, validate it as a closed output variant and construct it field by field. Never spread an owner DTO into an issuer response.
- At initial enrollment identify which subscriptions follow future values, which require evidence and which pin today's value. Ordinary edits to subscribed facts propagate on commit. No approval queue. An issuer who relies on a pinned verified name may still see “Proof expired”. The holder can see why.
- In `src/web/portal/account-page.tsx:AccountPage` add sections using `CardHeader`, `CardBody`, `ListRows` and `ListRow`. Keep the account's existing access and email controls. Reuse the same account in the console. Authorize editing as the signed-in person even if they are an issuer admin.

| Test | Required result |
| --- | --- |
| Date 1995-09-16, local service dates 2016-09-15 and 2016-09-16 | At-least-21 fails, then passes. Do not expose the transition time or the date to the verifier. |
| Same source, local date 2026-12-26 | The exact-age fixture is 31. The range fixture is 25–34. Each request receives only its selected representation. |
| Missing leap-day rule, missing locality, removed contact or unknown field | No guess, no implicit full field and no automatic replacement endpoint. |
| Two addresses, holder edits the street in the shared city | The city-only grant emits no history item. A separately authorized full-address subscription updates once. |
| Self-entered DOB and verified-only threshold | Do not claim verification. Offer attended proofing. |
| Display name edit after a one-time release, same edit with standing updates | No second release in the first case. Current view changes immediately in the second. |
| Organization attempts a profile write, or another card looks up desk data | Refuse. A desk entry never becomes a Person revision. |
