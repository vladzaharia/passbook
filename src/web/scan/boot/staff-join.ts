import { queryOptions } from '@tanstack/react-query';
import {
  type StaffAccess,
  StaffAccessSchema,
} from '../../../shared/contracts/scan-staff-access.ts';
import { SessionResponseSchema } from '../../../shared/contracts/session.ts';
import { api } from '../../lib/api.ts';
import { errorMessage, isApiError, UserMessageError } from '../../lib/errors.ts';
import { logNativeCode } from '../platform/native-shell-log.ts';
import { UI_COPY } from '../ui/copy.ts';
import { scanDeviceKey } from './device-key.ts';

export const staffAccessQuery = (userId: string) =>
  queryOptions({
    queryKey: ['scan', 'staff-access', userId] as const,
    queryFn: ({ signal }) => api.get('/api/v1/scan/me/access', StaffAccessSchema, { signal }),
    staleTime: 0,
    retry: false,
  });

/** Joins a session as the signed-in staff person. The server sets the scanner cookie. */
export async function joinStaff(sessionId: string) {
  const identity = await api.get('/api/v1/session', SessionResponseSchema);
  if (!identity.authenticated) throw new UserMessageError(UI_COPY.staffJoin.signedOut);
  // The scan contracts are heavy: they load on a join, not with the first paint.
  const { ScanSessionReadSchema } = await import('../../../shared/contracts/scan-session-read.ts');
  return api.post(
    '/api/v1/scanning-sessions/join-staff',
    ScanSessionReadSchema,
    { sessionId, deviceKey: scanDeviceKey() },
    { headers: { 'x-csrf-token': identity.csrfToken } },
  );
}

/** One sentence per refusal: what happened and what to do. */
export function staffJoinMessage(error: unknown): string {
  const copy = UI_COPY.staffJoin;
  if (isApiError(error)) {
    if (error.status === 429) return copy.rateLimited;
    switch (error.code) {
      case 'SCAN_STAFF_LINK_NONE':
        return copy.none;
      case 'STAFF_SIGN_IN_OIDC':
      case 'IDP_SIGN_IN_REQUIRED':
        return copy.oidc;
      case 'SCANNING_SESSION_PAUSED':
        return copy.paused;
      case 'SCAN_STAFF_SIGN_IN_OFF':
        return copy.off;
      case 'SCAN_STAFF_DEVICE_EXISTS':
        return copy.deviceExists;
    }
  }
  return errorMessage(error);
}

/** Orgs that have at least one open session; a linked org with none is not a choice. */
export function staffOrgs(access: StaffAccess) {
  return access.orgs.filter((org) => org.sessions.length > 0);
}

/** The refusals that a Polaris ID sign-in fixes: the sheet offers it. */
export function needsPolarisSignIn(error: unknown): boolean {
  return isApiError(error) && ['STAFF_SIGN_IN_OIDC', 'IDP_SIGN_IN_REQUIRED'].includes(error.code);
}

const NO_AUTO_START = 'scan.staff.noAutoStart';

/** After an unpair the page reloads unpaired: it must not rejoin by itself for the rest of the browser session. */
export function suppressStaffAutoStart() {
  try {
    sessionStorage.setItem(NO_AUTO_START, '1');
  } catch {
    logNativeCode('scan.staff.auto_start_storage_unavailable');
  }
}

export function staffAutoStartSuppressed() {
  try {
    return sessionStorage.getItem(NO_AUTO_START) === '1';
  } catch {
    logNativeCode('scan.staff.auto_start_storage_unavailable');
    return false;
  }
}
