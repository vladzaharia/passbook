# What changed since the last visit

**Decision.** Show the current profile immediately on an authorized operator record. Place the photo version used at the previous successful scan here beside it, with a second smaller historical photo when available. Under **Changed since [date]**, show clickable field names only. Selecting **Name** reveals the permitted history for that field. Never show the former name inline. The operator can admit a member under normal policy without approving, accepting or dismissing the update.

![Illustrative private desk view. Alex Rivera's current photo is large. Smaller photos show the last visit and an earlier version. Photo and Name are separate expandable rows.](operator-history.png)

*Private front desk, illustrated with synthetic data. The center of the existing operator workspace gains a current portrait, the last photo seen here, an earlier photo and two expandable fields. The change indicators have no effect on the green verdict.*

## Desktop and handheld surfaces

Use `src/web/scan/operator/workspace/workspace.tsx:OperatorWorkspace` and `operator/record/record.tsx:RecordScan` for the desk. Keep the activity rail, floor status where it fits, verdict band, keyboard commands, action strip and pass panels. Extend `RecordIdentity` in place. Keep `History` for visits and pass changes. A field's revision list has a separate read permission and retrieval path.

![Proposed staff phone, This pass. Current and previous photos and change rows appear under the existing verdict.](guide/inspector.png)

*On an authorized staff phone, open the existing pass inspector. Only the selected pass gets a comparison. Closing the sheet returns to the ordinary scanning view.*

On handhelds use `src/web/scan/result/pass-inspector.tsx:PassInspector` and `pass-tab.tsx:PassTab`. Place the comparison after the verdict in **This pass**. Never place old photos in the compact scan result, recent scans, customer display or lock screen. Hide the entire block while permissions are unknown. A site that requires a current photo before entry uses the staffed check before commitment, never a post-entry comparison as its authorization.

The illustrations use the [operator gallery](https://github.com/vladzaharia/passbook/blob/0cea716cf562f949d6f1418ce9b21680cfc7fbe3/src/web/scan/visual-operator.tsx) and [scanner gallery](https://github.com/vladzaharia/passbook/blob/0cea716cf562f949d6f1418ce9b21680cfc7fbe3/src/web/scan/visual-gallery.tsx) at the inspected main commit. The profile additions and Alex's synthetic data are static design overlays. The existing scanner has no central comparison service.

## Interaction

- **Current** stays large. Show the date the image took effect. Open a side-by-side comparison by selecting a prior thumbnail. The label **Last visit** shows the local visit date. **Earlier** shows the effective date of an older shared image. Prefer the actual previous-visit image even when intermediate uploads exist. Deduplicate identical versions. Never imply that a version was seen on a date when it was only uploaded.
- **View history** opens the authorized revisions newest first, with effective dates and an optional “Seen here” marker for a retained scan. A phone keeps the current portrait large and groups earlier versions in a compact thumbnail strip with a count. At narrow widths the strip moves below. Preserve space for the verdict and clearly label any offline snapshot.
- **Other changes** show a short list of field labels such as **Name**, **Membership**, **Access** or **Guest allowance**. Open a drawer for one field on click, tap, Enter or Space. Fetch dated values only after authorization at that point. Keep current and earlier values distinct. Do not send hidden values in HTML, accessibility labels, logs or a speculative history request. A label itself can disclose sensitive information. Suppress the entire row when the role cannot know the field changed.
- **Sensitive fields** are absent by default. A staffed gym normally has no date-of-birth history, document images, previous addresses, legal names, payment changes, medical information or proofing notes. If only an age threshold is authorized, show at most the current eligibility result. A changed profile is informational. It never proves fraud or triggers a new staff approval. A normal refusal on a revoked right still stands.
- **Privacy on shared equipment.** Clear the drawer, bytes, object URLs, cached view and pending requests on person change, timeout, desk lock, lost authority, role change or closure. Focus returns to the initiating row when appropriate. Use short-lived grants, visible keyboard focus, clear dates and text plus icons. Keep photo history and change markers off customer displays, unattended gates, venue boards and unrelated staff monitors. A public barcode scan cannot open the account.
- **Fast lanes** receive the admission decision first. Optional history and images load independently, with reserved space and a request generation check. Do not wait for thumbnails to unlock a gate. A location requiring a staffed visual comparison is a separate operating class. Show the current portrait there before the human check. Older pictures are never an automatic credential or a biometric comparison service.

## Establish one baseline per location

“Here” means the configured branch or venue, independent of which reader a person touches. Map the paired session and place to a stable, tenant-scoped `credential_sites.id` and a comparison purpose. One branch can have six entrances. North and South use separate site IDs even on one membership. An issuer may map a single event occurrence or zone to an explicit narrower comparison scope. Never derive the site from GPS, a label, a client parameter or staff-supplied text.

On main, `src/shared/contracts/scan-occupancy.ts:PlaceKeySchema` and `migrations/0074_scan_occupancy.sql:scan_place_revs` key occupancy by event or zone. A new event each Friday may still belong to one branch. Register a dated, authorized mapping from session plus event/zone to site and permitted scope. Missing or ambiguous mapping yields no comparison. Preserve separate staff/customer contexts and disjoint modes. Never combine a staff entrance with a public desk by default.

| Case | Comparison |
| --- | --- |
| First eligible scan here | Current record only. No “everything changed” message. |
| Another gate at the same branch | Use the same last accepted entry for the same scoped beneficiary. Card replacement or a Wallet presentation can preserve this continuity. |
| Failed read, preview, search, refused transaction, duplicate retry or held choice | Do not advance. A generic lookup alone cannot read history. |
| Checkout, retail purchase, staff sign-in, ticket for someone else | Separate context. Do not replace the membership entry baseline. If exits are compared, give them a separate purpose. |
| Group admission | One comparison for each authorized named beneficiary. No inherited personal history for anonymous guests or unlinked holders. |
| Same person, several passes | Compare only the approved view for the selected pass, beneficiary and location. Keep separate histories for each pass. Never show that another unrelated benefit disappeared. |
| Two successful changes of the same field, then a return to the original value | Signal a permitted intervening revision where meaningful. Deduplicate no-op saves. Do not compare values by plaintext or unsalted public hashes. |
| Interrupted link, expunged history or changed beneficiary | Show current state only. Changing ownership, withdrawing access and later re-enrolling cannot reattach a former holder's history. |

**Pass and presentation scope.** Always pin the [issued pass](pass-sharing.md) and current beneficiary. Include the permitted channels and history terms in `comparison_scope`. For a single-card restriction pin its assignment and binding generation. A different card then starts without that history. A continuing permission can cover the same pass on multiple named cards or explicitly permitted channels. Permit comparison across them only within the approved scope. Each observation and visible version reference retains its grant scope and permitted interval. A broader grant later cannot make earlier private versions visible.

**Commit order.** Take the baseline immediately before the current successful admission. Bind the prior snapshot and the exact current field references to the transaction's private comparison record. Advance the location head once in the writer's serialized admission transaction. A duplicate reads the same comparison pair instead of comparing the new snapshot to itself. Keep the received field versions distinct from later edits. An operator watching an open record sees a superseding edit immediately, still compared to the previous visit. Subsequent visits compare to what was current **at the last qualifying scan**.

The default qualification point is a successful committed entry. A site that needs actual presence can choose witnessed crossing when commissioning. It must then advance only on its first valid passage observation. If an admission is fully undone, invalidate its comparison and reference the latest surviving predecessor without overwriting later valid visits. Recheck each historical read. Do not silently compare a stale or ambiguous predecessor.

## Persistence, delivery and contracts

| Proposed extension | Boundary |
| --- | --- |
| `profile_site_scopes` | Scoped session, place, site, purpose, version and interval. One effective match. Revise on reader reassignment or branch changes. |
| `profile_visit_heads` | Unique `(org_id, mode, site_id, subject_id, relationship_id, relationship_generation, purpose, comparison_scope)`. Holds the last eligible observation and writer sequence. A different pass or beneficiary has its own key. |
| `profile_visit_observations` | Unique head, scoped transaction, beneficiary and entry effect. A predecessor must belong to the same head. Store writer generation and sequence, effective time, approved field set version, recipient-scoped version references and any later cancellation. No second copy of profile values. |
| `profile_version_grants` | Private index from random recipient-specific revision references to exact profile field version or issuer projection, visible interval, relationship ID and generation, terms, purpose, retention and erasure state. Deny values never shared with this relationship. No global revision or raw identifier in staff responses. |

The relationship ID is an issuer-local alias for the issued pass and beneficiary slot. Two memberships at the same site can both be on generation 1. They always have distinct IDs and comparison heads. Close the affected generation on withdrawal of the relationship, transfer or beneficiary change. Re-enrollment starts a new generation. Removing a field's history permission ends visibility of those versions even if the relationship continues. Restoring permission starts a new visible interval. Ordinary name and photo edits keep the same authorization and comparison head.

Use the same composite foreign keys, test boundaries and grant epochs as [other records](database.md). Read the current field heads and compact scoped references inside the commit where the same writer holds them. A delegated site only records the exact signed revisions it used, together with snapshot freshness. A site without current evidence can record an explicit unknown. Do not turn a later account lookup into a claim about what was seen earlier. Order by the authorized writer's generation and sequence, never a client clock. If disconnected independent writers cannot establish an order, suppress “last visit” until reconciled. A missing history service must not block an admission that requires no history.

**What staff actually saw.** “Last visit” describes the revision used for the successful admission at this location. Only label a version “Seen here” when an authorized display receipt reports that exact revision rendered in a private, visible staff view. It cannot prove human attention. No receipt or a lost acknowledgment means no claim of display. A consent decision, cache hit, automatic admission or kiosk screen never supplies this evidence.

**Connected update.** Commit the new revision and a durable invalidation record together. All subsequent authorized online reads use a current authority read, including while queues are delayed. Publish a prompt invalidation to each active, scoped subscription after commit. Include only a view handle and increasing recipient revision. The client removes stale content and refetches through the guarded route. A missed hint is recovered on focus, reconnect, a short active-view version check and the next scan. Do not replay the last card action. Targets are p95 **one second** and p99 **three seconds** from a successful save to a refreshed connected open record on the reference network. Measure request, fan-out, authorization, thumbnail fetch and paint. Recheck every five seconds while visible when push health is uncertain. Hide an expired live view rather than leave a stale authorization on screen.

An example private summary after a successful scan follows. Opaque synthetic references require the live requester's session. A summary omits every earlier text value.

```json
{
  "viewId":"019d6567-2020-7123-8000-000000000064",
  "siteLabel":"North Gym",
  "previousVisitAt":1797097320000,
  "changeFields":["portrait","display_name"],
  "photos":[
    {"role":"current","ref":"view_current"},
    {"role":"previous_visit","ref":"view_previous"},
    {"role":"earlier","ref":"view_earlier"}
  ],
  "canExpand":true,
  "revision":12
}
```

- Extend `src/shared/contracts/scan-history.ts` with a separate `scan-profile-history.ts`. Keep `HistoryFilterSchema` and the existing pass history endpoint. Add `GET /api/v1/scan/credential-transactions/{id}/comparison`, `GET /api/v1/scan/profile-views/{id}/fields/{field}` and `GET /api/v1/scan/profile-views/{id}/photos/{ref}`. Use a strict field registry and opaque cursor over at most ten items. Each view is short-lived and bound to actor, device, session, role, site, subject, purpose, transaction and recipient epochs. Opening the drawer never grants a new scope.
- For existing barcode, Wallet and legacy tag outcomes, `src/web/scan/operator/record/record.tsx` already has `o.scanId` from the current `scan/act.ts` path. Add `GET /api/v1/scan/scans/{id}/comparison` under the same authorization. Look up the unique scoped source scan and beneficiary in the observation index. For a party require the selected child and verify it belongs to the same successful action. Return unavailable for unmatched, stale or pre-feature observations. Do not guess by pass or nearest time. This path needs no credential transaction or new physical reader.
- Add explicit guards in `src/worker/modules/scan/routes-guards.ts` and `routes-profile-history.ts`. Check `history-scope.ts:readsAllowed`, `history-policy.ts:historyPolicy`, output lineage, photo permission, current beneficiary, relationship generation, applicable disclosure scope and card generation, field grant and staff role in `profile-history.ts`. Validate eligibility then and now. Main's `readsAllowed` permits managers to read receipts during a pause or closure. Require a separate active, unpaused staffed session with `session-hours.ts:sessionWindow(...).open` for every role on comparison, photo and field reads and refreshes. No API key or general scanner photo permission implies history permission.
- Use `repo-observations.ts` for admission writes and `repo-profile-history.ts` for scoped reads. `history.ts:recentFor` and `repo-card-history.ts:cardHistoryStmt` are bounded pass histories, unsuitable for guessing the last permitted branch observation.
- Extend `scan-hub.ts:ScanHub` with a versioned, targeted invalidation for an active authorized view. `live.ts:scanHub` is per organization and mode. Its current device control socket receives no display rows. Preserve that boundary and `live-auth.ts:liveRecipient` rechecks. Never broadcast profile values or store them in the live ring. Keep polling for authorized desks without that socket. Reuse `live-photo-delivery.ts:prepareLivePhoto`'s recheck after opening image bytes.
- On the web extend `src/web/scan/operator/record/{record-identity.tsx:RecordIdentity,record.tsx,use-history.ts}` and the typed `src/web/scan/api/scan-api.ts`. Key requests by view and generation, close stale drawers and discard late responses before paint. Retain `result/identity-row.tsx`'s compact and refused display exclusions. The branded static illustration above is a design reference.

**Retention choice.** Start comparisons within the existing `HISTORY_DAYS = 30` visit window. Propose an independently disclosed rolling maximum of **90 days and five superseded versions per field**, whichever removes more, for continuing photo or field-history relationships. Current values are separate. Shorter policy or withdrawal wins. The illustrated October photo is a retained photo version, independent of the December scan baseline. Where no history is allowed, show current only. Prior versions never include pre-membership uploads by default. A safety or privacy removal hides the version immediately, including thumbnails, and schedules deletion. Longer evidence holds are inaccessible to operators.

**Acceptance.** Simulate aligned branch readers with two updates, a simultaneous scan, a changed-back name, no-op upload, a withdrawn role during fetch, a disconnected phone, a dropped hint, a late response after a new customer, an erased prior name, a replaced credential, a transfer and an out-of-order venue upload. Test two same-site memberships at the same generation, withdrawal and re-enrollment, and a manager reading during pause or closure. Inspect network payloads as well as the screen. A closed name row carries no historical name. The next person sees none of the previous person's data. A change creates no approval, cannot change an existing receipt, and cannot silently expand permissions.
