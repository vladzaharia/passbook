# Wallet providers: current state

Retired 2026-11-25. The survey that stood here (five kill switches, no Google publish, Samsung refs never promoted)
described a codebase that no longer exists: CW1 to CW7, CW9b, CW10b, CW11, CW12-prep, GM1, GM2, the credential gaps
(0207, 0208) and event boundaries (0205) are on main.

Status as of 2026-12-01. Google and Samsung are released in Test and Live (owner decision 2026-12-01; migrations 0410, 0411, 0413, 0414). Released means an org issues once its plan has the wallet, its enrolment is On and its credential check passes. Samsung has no platform credential yet, so it issues nothing. Everything below is built; owner-gated items are marked.

- **Built:** conversion pipeline and both runtimes; designer Wallets tab (`src/web/admin/templates/designer/wallets/`); import fidelity report (`templates/upload-report.tsx`); per-item omission review (`templates/releases/wallet-review*.ts*`, Blocked rows); system candidate backfill for Google and Samsung (`projection-system-authority.ts`); per-provider, per-mode release with `draining` rollback (`wallet-providers/release.ts`, `0229`).
- **Journeys 2 and 18:** built for Google and Samsung, released.
- **Journey 19:** doc-shape fixtures and contract tests for both providers (Samsung: `test/samsung-contract`). No recorded fixtures: `tools/record-wallet-contract.ts` and `docs/runbooks/record-wallet-fixtures.md` wait on the owner.
- **E2E:** typed per-type, lifecycle (void, unvoid, delete, expiry), transfer, bundles for Google and Samsung; reissue, Live isolation and designer 390 px in `test/cross-wallet-e2e` (`e2e/94-wallets-reissue-live.spec.ts`).
- **Owner-gated:** journey 20 (real Pixel and Galaxy runs, Test then Live); Google issuer and class review; Samsung partner account and the Q13 and Q14 answers; recorded fixtures; enrolments turned On after the flip (the runbook's enable-ready).

## Default enrolment

A minute cron job (`wallet.enrolment_default`) enrols each entitled org in a released provider. No person acts.

- **Creates:** an org-level Test and Live enrolment per released provider and mode, on the platform source, each with its own callback key. Needs an active platform credential with a check passed in the last 24 h. Personal orgs are included. Developer, suspended, deleted and channel-blocked orgs are skipped.
- **Test:** On at once.
- **Live:** created Off. Turns On within about a minute of the org's first Test save for that provider. A shared save does not count.
- **Samsung:** enrolled once its platform credential is added and checked.
- **Never overrides:** any existing enrolment row (legacy, org-sourced, revoked, held, or switched Off). A row the org touches leaves the job's scope for good.
- **Runs:** every minute. At most 50 candidates and 10 commits per provider and mode. Steady state writes nothing.

Design: architecture.md. Product and journeys: product.md. Capabilities: capabilities.md.
