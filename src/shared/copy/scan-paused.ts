/** The Paused line: the pauser's role when the session names it, else the generic line. */
export const PAUSED_COPY = {
  line: 'Paused by {role}.',
  fallback: 'Paused by a manager.',
  roles: { door: 'Door', desk: 'Desk', manager: 'Manager', admin: 'Admin' },
} as const;
