import { PLATFORM_ADMIN_COPY as COPY } from '../../shared/copy/platform-admin.ts';
import { notice } from './org-closed.ts';

/** To every platform admin, and the one removed, when an admin is removed. */
export const platformAdminRevokedEmail = (base: string, who: string, by: string) =>
  notice(base, COPY.revokedSubject, COPY.revokedBody(who, by), undefined, COPY.revokedTitle);
