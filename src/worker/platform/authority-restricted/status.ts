import type { RestrictedEntries } from './types.ts';

/** A note's target orgs are written by the status repo under a platform grant (open, edit) and by the org purge in raw SQL; no tenant grant writes them. */
export const statusRestricted: RestrictedEntries = {
  restricted: {
    status_incident_orgs: ['platform.status.incident_open', 'platform.status.incident_edit'],
  },
};
