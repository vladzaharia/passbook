import type { OrgMembership } from '@/shared/contracts/org-membership.ts';
import { useTemplate } from '../templates/api.ts';

/** The issuing template the wizard maps onto: only one this principal may read in this organization. */
export function useSelectedTemplate(
  membership: OrgMembership | undefined,
  orgId: string | undefined,
  templateId: string,
) {
  const templateOrg = membership?.capabilities.includes('templates:read') ? orgId : undefined;
  const template = useTemplate(templateOrg ? templateId || undefined : undefined, templateOrg);
  const data = template.data;
  const selectedTemplate =
    templateOrg && data && (data.orgId === null || data.orgId === templateOrg) ? data : undefined;
  return { templateOrg, selectedTemplate };
}
