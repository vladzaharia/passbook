import { PLATFORM_ADMIN_COPY as COPY } from '../../shared/copy/platform-admin.ts';
import { notice } from './org-closed.ts';

/** To every platform admin when one is added. */
export const platformAdminGrantedEmail = (base: string, who: string) =>
  notice(base, COPY.grantedSubject, COPY.grantedBody(who), undefined, COPY.grantedTitle);
