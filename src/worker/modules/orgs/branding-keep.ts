import type { z } from 'zod';
import type { OrgBrandingSchema } from '../../../shared/contracts/orgs.ts';

type Branding = z.infer<typeof OrgBrandingSchema>;

/** Images are set only by the upload endpoint, so an update keeps the stored ones. */
export function keepImages(next: Branding, stored: string): string {
  const { logo: _logo, icon: _icon, web: _web, mark: _mark, ...rest } = next;
  const prev = JSON.parse(stored) as Branding;
  return JSON.stringify({
    ...rest,
    ...(prev.logo ? { logo: prev.logo } : {}),
    ...(prev.icon ? { icon: prev.icon } : {}),
    ...(prev.web ? { web: prev.web } : {}),
    ...(prev.mark ? { mark: prev.mark } : {}),
  });
}
