---
tags: runbook, polaris-id, auth, production
---
# Platform Admin Grant and Remove

Platform admin is managed in the Console. Grant and remove need a platform admin session and a step-up (sign in again with Polaris ID when asked). Users group members are derived from sign-in and read-only; add people to the users group in Polaris ID, not here.

## Grant

1. Platform, Users, open the user, Access card, Platform admin row, Make admin. The user must be active and have signed in with Polaris ID.
2. Or Platform, Polaris ID, Groups, Platform admins, Add admin.
3. Confirm. A notice goes to the other admins.

A Polaris ID row with source Polaris ID was added in Polaris ID directly. Confirm adopts it into PassBook.

## Remove

1. Platform, Polaris ID, Groups, Platform admins, Remove on the row. Removal from Polaris ID is queued.
2. A row marked pending is still leaving Polaris ID. Wait for it to finish, then confirm.
3. If the person is still in the Polaris ID group, use Remove in Polaris ID.

## Refusals

| Error | Meaning | Action |
| --- | --- | --- |
| IDP_ADMIN_LAST | Last platform admin | Add another admin first |
| IDP_ADMIN_PENDING_REMOVAL (409) | Removal still in progress | Wait, then confirm |
| IDP_ADMIN_REVOKE_LIMIT (429) | Too many removals in an hour | Wait an hour |
| IDP_ADMIN_PINNED | Pinned in configuration | Follow [Polaris ID Pin Platform Admins](polaris-id-pin-platform-admins.md) |
| IDP_PLATFORM_ADMIN (409) | Account is a platform admin | Remove platform admin first |
| 503 | Polaris ID group unreadable | Retry when Polaris ID answers |

## Verify

Platform, Polaris ID, Groups lists the admin with source and no pending mark.
