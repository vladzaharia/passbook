import { queryOptions } from '@tanstack/react-query';
import {
  BadgeNotMeResponseSchema,
  SetBadgePinResponseSchema,
} from '@/shared/contracts/scan-badge-onboarding.ts';
import { MyBadgesSchema } from '@/shared/contracts/scan-badges.ts';
import { api } from '../../lib/api.ts';

export const myBadgesKey = ['me', 'badges'] as const;

export const myBadgesQuery = queryOptions({
  queryKey: myBadgesKey,
  queryFn: ({ signal }) => api.get('/api/v1/me/badges', MyBadgesSchema, { signal }),
  refetchOnWindowFocus: 'always',
});

const pinPath = (staffId: string) => `/api/v1/me/badges/${encodeURIComponent(staffId)}/pin`;

/** First set: the setup code and the new PIN go together. The code is never kept after this call. */
export const setFirstPin = (v: {
  staffId: string;
  badgeId: string;
  setupCode: string;
  pin: string;
}) =>
  api.put(pinPath(v.staffId), SetBadgePinResponseSchema, {
    badgeId: v.badgeId,
    setupCode: v.setupCode,
    pin: v.pin,
  });

export const badgeNotMe = (v: { staffId: string; badgeId: string }) =>
  api.post(`/api/v1/me/badges/${encodeURIComponent(v.staffId)}/not-me`, BadgeNotMeResponseSchema, {
    badgeId: v.badgeId,
  });

/** Change: the current personal PIN proves it; the staff PIN does not. */
export const changePin = (v: { staffId: string; current: string; pin: string }) =>
  api.put(pinPath(v.staffId), SetBadgePinResponseSchema, { current: v.current, pin: v.pin });
