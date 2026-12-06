---
tags: runbook, polaris-id, auth, production
---
# Platform Admin Grant and Remove

Platform admin is managed in the Console. Grant and remove need a platform admin session and a step-up (sign in again with Polaris ID when asked). The users group follows PassBook access and is read-only; add people to PassBook, not to the group. Break-glass sessions and API keys cannot grant or remove.

## Grant

1. Platform, Users, open the user, Access card, Platform admin row, Make admin. The user must be active and have signed in with Polaris ID.
2. Or Platform, Polaris ID, Groups, Platform admins, Add admin.
3. Confirm. A notice goes to the other admins.

A row badged Added in Polaris ID was added in Polaris ID directly. Confirm adopts it into PassBook; Remove in Polaris ID takes it out of the group. The Access card shows the same two actions.

A row marked No PassBook account has not signed in to PassBook yet. It can only be removed in Polaris ID (by its Polaris ID subject; a pinned one cannot); Confirm appears after their first sign-in.

## Remove

1. Platform, Polaris ID, Groups, Platform admins, Remove on the row. If Polaris ID is frozen or unreachable, the removal is queued and the row shows Removal pending.
2. A row marked Removal pending is still leaving Polaris ID. It has no actions; check again once Polaris ID answers.
3. If the person is still in the Polaris ID group, use Remove in Polaris ID.

## Refusals

| Error | Meaning | Action |
| --- | --- | --- |
| IDP_ADMIN_LAST | Last platform admin | Add another admin first |
| IDP_ADMIN_PENDING_REMOVAL (409) | Removal still in progress | Wait until the row clears, then retry |
| IDP_ADMIN_SELF (409) | You tried to remove yourself | Ask another admin |
| IDP_ADMIN_TARGET (409) | Grant on an account that is not active or has not signed in with Polaris ID | Wait for their first Polaris ID sign-in |
| IDP_ADMIN_REVOKE_LIMIT (429) | Too many removals in an hour | Wait an hour |
| IDP_ADMIN_PINNED | Pinned in configuration | Follow [Polaris ID Pin Platform Admins](polaris-id-pin-platform-admins.md) |
| IDP_PLATFORM_ADMIN (409) | Role revoke or offboard of a platform admin | Remove platform admin first, then retry |
| IDP_UNAVAILABLE (503) | Polaris ID cannot change admins yet, or the group is unreadable | Retry when Polaris ID answers; controls hide while the binding lacks protected members |

## Verify

Platform, Polaris ID, Groups lists the admin with its source badge and no Removal pending mark; the Access card shows Platform admin On or Off to match.
