import type { FormsOrg } from './types.ts';

/** The org's square mark (logo, else its initial) and name. */
export function OrgMark({ org, small }: { org: FormsOrg; small?: boolean }) {
  return (
    <span className="pf-org" data-small={small || undefined}>
      <span className="pf-org-mark" style={{ background: org.color }} aria-hidden="true">
        {org.logoUrl ? <img src={org.logoUrl} alt="" /> : org.name.slice(0, 1)}
      </span>
      <span className="pf-org-name">{org.name}</span>
    </span>
  );
}
