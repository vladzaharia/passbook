import type { RestrictedEntries } from './types.ts';

/** A note's target orgs are platform-written (the status repo and the org purge, raw SQL): no grant, tenant or platform, writes them. */
export const statusRestricted: RestrictedEntries = {
  restricted: {
    status_incident_orgs: [],
  },
};
