/** Words of the platform admin notice and its refusals. */
export const PLATFORM_ADMIN_COPY = {
  grantedSubject: 'A platform admin was added',
  grantedTitle: 'New platform admin',
  grantedBody: (who: string, by: string) =>
    `${by} made ${who} a platform admin. They can now manage every organization and Polaris ID access. If this was not expected, remove them in Platform, Users.`,
  revokedSubject: 'A platform admin was removed',
  revokedTitle: 'Platform admin removed',
  revokedBody: (who: string, by: string) =>
    `${by} removed ${who} as a platform admin. If this was not expected, sign in with Polaris ID and check Platform, Users.`,
  revokeLimit: 'Too many platform admins removed. Wait an hour, then retry.',
  pendingRemoval:
    'This admin was removed in PassBook and is still leaving Polaris ID. Confirm after it finishes.',
  self: 'You cannot remove yourself. Ask another platform admin.',
  last: 'This is the last platform admin. Add another before removing them.',
  pinned: 'This admin is pinned in the configuration. Change the configuration first.',
  target: 'Only an active user who has signed in with Polaris ID can be made a platform admin.',
} as const;
