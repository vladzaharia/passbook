import {
  type CustomerReviewCommand,
  CustomerReviewResultSchema,
} from '../../../shared/contracts/profile-customer.ts';
import {
  type ProfileOutcome,
  ProfileOutcomeResultSchema,
  type ProfilePreflight,
  ProfilePreflightResultSchema,
} from '../../../shared/contracts/scan-profile-checks.ts';
import {
  StaffProfileViewSchema,
  type ViewProfile,
} from '../../../shared/contracts/scan-profile-view.ts';
import type { ScanRequest } from './scan-api-support.ts';

export function profileCalls(request: ScanRequest) {
  const sensitive = (signal?: AbortSignal) => ({ sensitive: true, ...(signal ? { signal } : {}) });
  const attempt = (id: string) => `/profile-checks/${encodeURIComponent(id)}`;
  return {
    profileCustomer: (id: string, body: CustomerReviewCommand, signal?: AbortSignal) =>
      request(
        'POST',
        `${attempt(id)}/customer`,
        CustomerReviewResultSchema,
        body,
        sensitive(signal),
      ),
    profilePreflight: (input: ProfilePreflight, signal?: AbortSignal) =>
      request('POST', '/profile-checks', ProfilePreflightResultSchema, input, sensitive(signal)),
    profileView: (id: string, body: ViewProfile, signal?: AbortSignal) =>
      request('POST', `${attempt(id)}/view`, StaffProfileViewSchema, body, sensitive(signal)),
    profileOutcome: (id: string, body: ProfileOutcome, signal?: AbortSignal) =>
      request(
        'POST',
        `${attempt(id)}/outcome`,
        ProfileOutcomeResultSchema,
        body,
        sensitive(signal),
      ),
  };
}
