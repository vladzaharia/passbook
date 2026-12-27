# What the platform implements today

**Evidence cut, 26 December 2026.** These are static traces of the checkout and tests, including comparisons against fetched Git history. They do not establish what a particular production account, phone or reader supports.

| Reference | Exact Git tree | How to read this chapter |
| --- | --- | --- |
| Local | [06cb6d6fc14f62cf023a2664afa160b1c45c0d92](https://github.com/vladzaharia/passbook/tree/06cb6d6fc14f62cf023a2664afa160b1c45c0d92) | Supplied checkout, sweep 36, migrations through `0523` |
| Main | [0cea716cf562f949d6f1418ce9b21680cfc7fbe3](https://github.com/vladzaharia/passbook/tree/0cea716cf562f949d6f1418ce9b21680cfc7fbe3) | Fetched `origin/main`, sweep 141, migrations through `0606`. Matches the earlier investigation's SHA and contains 4,281 commits beyond local. Initial integration baseline. |
| Manager, input and pass-sharing review | [aa55d57f0d7f7ff2d9aed28c8d93cec1fb02d3f1](https://github.com/vladzaharia/passbook/tree/aa55d57f0d7f7ff2d9aed28c8d93cec1fb02d3f1) | Main through sweep 146. Rechecked approval, staff, customer entry and kiosk paths. The intervening scanner result-pane and verdict-border changes leave the relevant services and contracts intact. |

Unless qualified, paths and identifiers refer to main. Below, `scan/`, `passes/`, `nfc/` and other module names start at `src/worker/modules/`. `web/` starts at `src/web/`. Numeric prefixes name files in `migrations/`. The project rules in `AGENTS.md` and `docs/engineering-standards.md` govern layering. `docs/design/platform-architecture.md` and `docs/design/scanner/scanner-architecture.md` describe earlier intent. The conflicts that matter here are resolved by code.

## Platform boundary

| Area | Execution path and durable state | Implication |
| --- | --- | --- |
| Request | `src/worker/index.ts` fetch → `src/worker/app.ts:createApp` → request context, host and scan gates, security headers, API log/version gate → ordered `app-routes-tenant.ts` mounts. `platform/openapi.ts:register` declares the Hono spec and handler. | Extend the Worker and `/api/v1`. Keep schema validation in shared Zod contracts, decisions in services, SQL in repositories. |
| Principals | `auth/routes.ts` OIDC, native and magic link flows, `src/worker/stores.ts`, `platform/auth.ts:requireCaller`, `requireHolderSession`, `requireAdmin`. `users`, `user_emails`, `auth_identities`, `sessions`, `api_keys`, `org_memberships`. Organization sign-on and provisioning use `org-sso/` and `org-scim/`. | Preserve session CSRF, API key scopes, key mode, membership and staff authority. A platform admin role alone conveys no tenant spending permission. |
| Identity | `identities/resolver.ts:createIdentityResolver` and `db-resolver.ts:resolveRow` resolve signing material from `signing_identities` and configured bindings. `passes.identity_id` points there. | This identity signs an Apple pass. Login subjects, people and card keys have different lifecycles. |
| Pass | `0001_platform.sql` plus later migrations. `holders/service-operations.ts:toHolder` derives unassigned, waiting or owned from `passes.holder_email` and `owner_user_id`. `holders/service-attach.ts:attachWaitingPassesForEmail` and attach blocks cover verified attachment. | A holder is a relationship on a pass. There is no authoritative global holder table to extend. Keep unclaimed and guest passes possible. |
| Authority | `platform/authority.ts:grant`, `jobGrant`, `scan/scan-write-grant.ts:scanWriteGrant` and `0052_authority_epochs.sql`. The transaction rechecks current authority and compares snapshots by epochs. Mutations use granted audit writes, including `audit/repo-granted.ts:grantedAudit`, into `audit_log`. | Keep trigger-owned epochs separate from immutable fields, volatile timestamps and credential generations. Denials roll back the guarded write. See `docs/design/authority-epochs.md`. |
| Storage and work | `wrangler.jsonc` binds D1 `DB`, R2 `BUCKET`, `JOBS`, `WEBHOOK_JOBS`, `JOBS_DLQ`, Durable Object `SCAN_HUB`, Workflows, service bindings and Analytics Engine `EVENTS`. `index.ts` delegates queue and scheduled work. `src/worker/jobs/{registry,cron}.ts` own dispatch and timing. | D1 holds business state. R2 artifacts, queue deliveries, webhook calls and live screen traffic have separate failure boundaries. |
| Delivery | `webhooks/{kick,dispatch,deliver,sign}.ts` wake, claim lanes, send and sign deliveries. `0090_webhooks.sql` defines `event_feed`, `webhook_endpoints`, `webhook_deliveries` and `webhook_attempts`. `events/` and `0010_events.sql:pass_events` track pass history. | An outbound event, a pass event and a scheduled `scan_events` row have different meanings. Keep consumers idempotent. |
| Secrets | `platform/crypto.ts:loadKekRing`, `encryptSecret`, `decryptSecret`, `rewrapSecret` and `derivedHmacKey` cover envelopes and scoped digests. `nfc/keyset-seal.ts` adds NFC-specific context. | Keep encrypted material inside the authorized service. New issuer roots require separate custody and operation-level access. |
| Release | `docs/operations.md` and `.github/workflows/deploy.yml` tie production to successful main CI. Auxiliary Workers deploy first. `docs/api.md` and `docs/extending.md` describe scopes, examples, connectors, templates and registry generation. | No deployment or schema change is needed to read this specification. Future RPCs must bridge a version of skew. |

## Issuance, mutation and delivery

1. `POST /api/v1/passes` enters `passes/routes-write.ts:registerWriteRoutes` and `create.ts:createPassIdempotent`. The request and stable hash reserve a retryable operation. `create-release.ts:resolveCreateRelease` and `create-row.ts:createPassRowWithRelease` pin the approved release, tenant, template, identity and inputs.
2. `passes/builder.ts:buildArtifact` resolves the version and either builds a preview or uses `src/passkit/index.ts` exports `buildPass`, `signPass` and `packagePassBytes`. `template_versions` and `template_releases` govern publication. `src/passkit/behaviors/registry.ts` dispatches behaviors such as `term`, `upcoming-events` and `venue-locations`. `src/passkit/template/scan.ts` describes scan actions. A pass rendering rule never confers a new scanner right.
3. `create-row.ts` rechecks authority before `BUCKET.put` and the guarded `insertPass`. D1 holds the artifact reference, release, credential references and business facts. Upload alone cannot issue a pass. `passes/publish.ts:publishPass` and `publish-flow-commit.ts:commitPublishArtifact` publish subsequent revisions. `service-status.ts:setPassStatus` handles void and unvoid. `remove.ts` and deletion have separate implications for device copies and future scans.
4. `apple/routes.ts` serves device registration, change list, current pass and personalization endpoints. `delivery/` handles push and mail. `wallet-providers/wallet-availability.ts:walletAvailability`, `runtime-google*.ts`, `runtime-samsung.ts` and `sync-operation*.ts` implement provider-specific offers, credentials, projections, callbacks and updates. See `0037`, `0112`, `0417–0419`, `0437` and `0503`. Code for Google and Samsung exists. Actual availability depends on release, account, credential, mode and enrollment gates. A Google Wallet pass does not establish Smart Tap acceptance.
5. `bundles/service.ts:createBundle` joins `bundles` and `bundle_passes` (`0011`) for delivery. Individual pass artifacts and states remain independent. `scan/group.ts:actGroup` derives member idempotency keys and records individual outcomes (`0123_bundle_check_in.sql`). A delivery bundle is no proof that everyone entered together.

## Pairing and scope before a read

`scan/pairing.ts:createPairing` creates a short-lived code (10 minutes, HMAC lookup). `routes-pair.ts` exposes preview and `POST /api/v1/scan/pair`. `completePairing` claims the code under a grant, installs a device credential and handles replacement. `setScannerCookie` and the session endpoint provide scanner continuity. `scan/guard.ts:requireScanActor` resolves the caller, CSRF where appropriate, rate and device restrictions, binds the scanning session, verifies staff scope and captures epochs. Credentials for a paired device, a till API key and a scoped console action are distinct.

`0014_scan.sql` defines scanners, staff, events, scans and gates. `0023` adds setups. `0024_scanning_sessions.sql` introduces `scanning_sessions` and `scanning_devices`. `0073` attaches `scan_zones` through `scanning_session_zones`. `0022` and `0074` establish presence and place revisions, with event occupancy in `0165`. The historical `scan_stations` model was superseded. `scan/scan-hub.ts:ScanHub` distributes live state. Admission still requires a guarded decision. `scan/scanner-credential-lost.ts` distinguishes loss requiring repair from configuration drift requiring refresh.

## Ten execution traces

### 1. Read Basic

The phone shells host the shared `/scan` application. `web/scan/input/native-reader.ts:connectNativeReader` accepts a bridge-v2 `nfc-tag` message as `{method:"nfc",tag}`. External card events use `web/scan/input/reader/reader-source.ts`. The reader source is informational. The machine enters `web/scan/machine/reduce-read.ts:begin`. A door can act directly. A desk can first call `/api/v1/scan/resolve` and then `/actions` under the same prefix.

`scan/resolve-tag.ts:resolveTag` or `actTag` calls `evaluate-tag.ts:tagReadOf`. An incomplete read stops. `nfc/systems/registry.ts:recogniseTag` tries SUN then UID. `systems/uid.ts:UID_SYSTEM.identify` uses `tag-ref.ts:readableUid` and `tagRef`, with a canonical UID and a keyed digest scoped by organization and test/live mode. A qualifying UID takes precedence during recognition. A subsequent unknown UID can still route to a code from NDEF in `resolve-tag.ts:readOf`. With neither recognized tag system, NDEF may also be a code. `planTagReads` checks platform and tenant switches, other mode, stored system, active status, lost state, binding, type, owner and accepted codes. A UID-only read of a stored SUN tag fails. See `scan/tags-reader-source.test.ts` and `tags-assurance.test.ts`.

### 2. Read TrueTag

A recognized URI enters `scan/tags-sun.ts:verifiedSunId` and `nfc/systems/sun.ts:verifySunTap`. A successful cryptographic check supplies the tag reference, counter and key version. `planTagReads` checks the stored reference and `sunUse`. Resolve is a preview. The action claim in `scan/act-claim-grant.ts:claimGrant` checks freshness and `sunSeenOnGrant` consumes via `nfc/repo-sun.ts:consumeSun` or records a narrowly scoped follow-up. A later refusal can therefore leave a used counter. No general replay grace applies. See [formats and provisioning](credential-profiles.md) and `scan/tags-sun-{followup,uid-fixed,own-key}.test.ts`.

### 3. Bind one pass

`scan/routes-tags.ts` exposes `/tags/inspect`, `/tags/bind` and binding undo below `/api/v1/scan`. `tags-bind.ts:bindOnScanner` checks assignment rights, the tag read, replay, accepted level, required manager approval and `tags-inspect.ts:cardPass`. A scanned pass and a manual lookup have different possession requirements. Preview returns warnings without binding. `nfc/tags.ts:decideBind` and `policy.ts:bindPolicy` handle moves, limits, type and expiry. `scanWriteGrant` with `nfc/repo-tags-write.ts:addBind` creates or reuses `nfc_tags`, ends the old binding where authorized, writes `tag_bindings` with holder generation and owner, and records SUN state when relevant. Same-key retries replay. Binding alone needs no change to the tag. `nfc/enrollments.ts:requestEnrollment` also supports a remote request to a scanner with a 90-second lifetime. See `tags-bind-replay.test.ts` and `tags-policy-enroll.test.ts`.

### 4. Bind a user

The same path with `binding:"user"` requires `assignAll` authority and an active owner account. An email alone cannot satisfy it. The row retains an anchor `pass_id` and `user_id`. `scan/repo-tags-resolve.ts:tagPassIds` expands it at use time to undeleted passes owned by that active user **in this organization and mode**. Credentials are not copied onto the tag. A pending transfer cannot qualify by user expansion. `0088_nfc_tags.sql:passes_tag_bindings_follow` can move the anchor to a remaining owned pass or end it. See `tags-resolve-users.test.ts`.

### 5. Select the pass

`tagCandidatesStmt` reads at most eight candidates, active before voided/removed, then creation time and ID. `planTagReads` filters commitment, policy and type. `scan/tag-choose.ts:chooseTagPass` drops NFC-disabled channels, respects an in-set pin, narrows by session and event, then ranks inside, active, member before guest, anchor, age and ID. An inside pass alone answers to prevent a second admission. Otherwise up to **four** are evaluated, stopping on an acceptable action. The first success, then heads-up, then first refusal wins. There is no general request for the user to choose at this point. A desk can see unchecked candidates. This can miss the fifth valid evaluation or ninth loaded row. See `tags-resolve-flow.test.ts` and [replacement rules](credential-selection.md).

### 6. Check in

`scan/routes.ts` accepts `POST /actions`. `act.ts:act` and `act-claim.ts:requestHashOf` handle scoped idempotency. A tag request hashes its keyed reference. A completed retry replays the stored target. `claimOnGrant` inserts the pending scan. `resolve-evaluate.ts:evaluate` checks eligibility, channel, accepted codes, event, access, presence and approvals. `act-approval.ts:executeApprovedAction` leads to `act-check-in.ts:commitCheckIn`. `act-check-in-success.ts:commitCheckInSuccess` builds gate, occupancy and held variants. Main's `act-check-in-grant.ts:openCheckInGrant` calls `scanWriteGrant` with release, pass, actor, event, access and credential checks. `capacityOf` uses `repo-gates.ts:capacityFullPredicate`. `act-check-in-statements.ts:addCheckInStatements` ties the winning gate to presence, finalized scan and effects. A racing admission or changed authority cannot be resolved by an earlier green preview. See `gate-claim-cas.test.ts` and `events-presence.test.ts`.

### 7. Change a value

The same claim and approval path calls `act-value.ts:commitValue`. `effects-value.ts:valueRequestIssue` and `valueEffect` handle `add`, `take`, `set` and `use_up`, stamps and money-shaped input precision. `act-value-guard.ts` enforces caps. On a changing pass `publishPass` recomputes the effect against the current version. `act-value-statements.ts:addValueStatements` attaches gate, scan and event changes to the publish grant. A held or unchanged branch still records its proper result. `undo-value.ts` handles undo. These are pass mutations. They have no matching liability, clearing or merchant settlement accounts. See `act-value-{race,approval,set,stamps}.test.ts`.

### 8. Decide offline

`src/shared/scan-offline.ts:offlineModeOf` maps to `stop`, `decide` or `list`. `scan/offline-policy.ts:requireOfflineList` limits lists to a paired device, entry-only, single or daily check-in, no zones, no access manifest, no value actions. `scan/roster.ts:rosterFor` pages scoped hashes, status, refusal and entry state, with a server stamp. The cap is 50,000 hash entries and the TTL is 24 hours. A rolling handle in a list does not provide online freshness. Main adds typed QuadCode handling with staff review.

`web/scan/machine/reduce-read.ts` excludes `input.tag` from the offline code branch and returns `TAG_OFFLINE`. `offline/controller.ts` requires a code. `offline/decide.ts` handles a listed entry, a refusal or a staff decision. `queue-store.ts` and `seal.ts:openSealer` protect queued code evidence before a positive local outcome and the roster is marked in. An unavailable seal prevents durable queuing. This is neither an offline SUN verifier nor an offline UID binding resolver. See `offline-roster.test.ts`, `offline-seal.test.ts` and `web/scan/offline/offline.test.ts`.

**Signed records in source.** PassBook has issued no physical cards. `src/shared/tag-record.ts:encodeRecordBody` currently models a nine-byte header, one to eight eight-byte handles and a 64-byte signature. `tag-record-sign.ts:recordSignedInput` binds the bytes to the issuer, mode, technology and UID. `tag-record-issue.ts`, `tag-record-fit.ts` and `test/vectors/tag-record.json` reflect that internal model. `src/shared/contracts/tag-records.ts` and `scan-session.ts` describe roster bounds of 64 keys, 50,000 subjects and eight pass references per subject. `nfc/tag-writes.ts:startedOf` returns `record: null`. `web/scan/input/native-reader.ts` builds a read without signed bytes. `scan/batch.ts:syncBatch` processes code seals. These pieces do not deliver signed offline tag admission. The [release specification](offline-tags.md) defines the first issued record.

### 9. Synchronize

`web/scan/offline/sync.ts:syncQueue` sends up to 50 items per batch and removes answered keys only. `scan/routes-offline.ts` calls `batch.ts:syncBatch`. It authenticates the device, orders by client timestamp and original position, reads prior outcomes, opens sealed codes, checks roster evidence and time/session windows, clamps implausible times and re-enters the action path where allowed. Main distinguishes a confirmation of an uncertain online attempt from a new offline act. `repo-roster.ts:recordOfflineRead` records the device's decision and conflict against server outcome in `scan_offline_reads`. A staff claim is distinct from live attribution. Old reads can end without an effect. An already-open door cannot be physically undone by a later conflict. See `offline-batch.test.ts` and `offline-timing.test.ts`.

### 10. Transfer or rotate

`holders/routes.ts` → `service-operations.ts:changeHolder`, or `service-rotate.ts:rotateOwnPassCredentials` → `passes/credential-transfer.ts:startCredentialTransfer`. A fresh build checks the approved release, target authority, old and replacement references and tombstones. A static collision may require reissue. `repo-credential-transfer.ts:startTransferBatch` records a pending transfer, advances credential and link generations, rotates the download reference, retires old evidence in `pass_credential_tombstones`, clears affected registrations and queued work, and ends pass bindings on holder change. Same-holder rotation can keep bundle membership. `finishCredentialTransfer` waits for retirement proof, rebuilds the approved artifact, then `repo-credential-transfer-finish.ts:finishTransferBatch` settles it. A deferred finish stays pending. See `0042_pass_credential_generation.sql`. `passes/pass-replaced.ts:replacementOf` separately follows replacement links. Neither operation replaces the silicon.

### Shared issuance constraint

- `nfc/systems/sun.ts:verifySunTap` refuses another organization's keyset before treating the read as verified. `nfc/repo-sun.ts:sunFreshCheck` and `consumeSun` guard the counter update. `nfc/tag-keying-create.ts:checkKeyJob` and `tag-key-start.ts:startKeyJob` cover live per-tag blank keying. A spare assignment alone cannot create a shared card. See the [proposed restricted physical issuer](public-supply.md).

## Differences that affect a build

| Concern | Local | Main |
| --- | --- | --- |
| NTAG | `program.ts:genuineUid` and blank-program recovery exist. | Adds `0524` rekey, `0531` Basic write holds, `0552` jobs, `0556` program link and `0571` keying, including `nfc/tag-job-start.ts`. |
| Scanner | Grant logic is in the check-in success path. | Extracted `act-check-in-grant.ts`, additional accepted-code and identify rules, including `0564` and `0576`. |
| Offline | Sealing already appears in `0521`. | Extends `scan-batch-item.ts` with identify origin, roster and reconciliation rules. Raw tags still stop offline. |
| Billing | `0467` provider, credits and outbox. | Adds `0528` statements and `0529` collection. Still organization billing. |
| Apple VAS | Native bridge recognizes the source. | Both trees' `native-reader.ts` answer `apple-vas` with error and `unsupported()`. The `vas_keys` schema, `src/shared/contracts/nfc.ts` and a native probe do not establish a working VAS acceptance service. |
| Signed records | Shared codecs and contracts present. | Same distinction between codecs and reachable offline paths. See [credential profiles](credential-profiles.md). |

[Repository changes by module](backend-integration.md) maps this evidence to the proposal. [Payments](payments.md) separates the existing Stripe recipes from merchant collection.
