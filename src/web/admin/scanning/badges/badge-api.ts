import { useQuery } from '@tanstack/react-query';
import type { z } from 'zod';
import {
  BadgeInviteResponseSchema,
  BadgeNotMeResponseSchema,
  SetupCodeIssueSchema,
} from '@/shared/contracts/scan-badge-onboarding.ts';
import {
  LinkStaffBadgeResponseSchema,
  ResetBadgePinResponseSchema,
  StaffBadgeListSchema,
  StaffBadgePreviewSchema,
  StaffBadgeSchema,
} from '@/shared/contracts/scan-badges.ts';
import { api } from '@/web/lib/api.ts';

export type StaffBadge = z.infer<typeof StaffBadgeSchema>;
type BadgePreview = z.infer<typeof StaffBadgePreviewSchema>;
/** A one-time code: held in component state only, never in a query or mutation cache. */
export type SetupIssue = z.infer<typeof SetupCodeIssueSchema>;

const staffPath = (staffId: string) => `/api/v1/scan-staff/${encodeURIComponent(staffId)}`;
const badgePath = (staffId: string, badgeId: string) =>
  `${staffPath(staffId)}/badges/${encodeURIComponent(badgeId)}`;

export const staffBadgesKey = (orgId: string, staffId: string) =>
  ['admin', 'scanning', 'staff-badges', orgId, staffId] as const;

/** The person's current badges. Reads never carry a setup code. */
export function useStaffBadges(orgId: string, staffId: string) {
  return useQuery({
    queryKey: staffBadgesKey(orgId, staffId),
    queryFn: ({ signal }) =>
      api.get(`${staffPath(staffId)}/badges`, StaffBadgeListSchema, { query: { orgId }, signal }),
  });
}

/** What a link would use: the masked holder email and the tags it would accept. */
export function useBadgePreview(orgId: string, staffId: string, passId: string | null) {
  return useQuery({
    queryKey: ['admin', 'scanning', 'staff-badge-preview', orgId, staffId, passId],
    enabled: passId !== null,
    retry: false,
    queryFn: ({ signal }) =>
      api.get(`${staffPath(staffId)}/badges/preview`, StaffBadgePreviewSchema, {
        query: { orgId, passId: passId ?? '' },
        signal,
      }),
  });
}

// Direct calls, never useMutation: the mutation cache would keep the code.
export const linkBadge = (orgId: string, staffId: string, preview: BadgePreview) =>
  api.post(
    `${staffPath(staffId)}/badges`,
    LinkStaffBadgeResponseSchema,
    { passId: preview.passId, acceptedTags: preview.tags.map((t) => t.id) },
    { query: { orgId } },
  );

/** A fresh code for a link whose person has no badge PIN yet. */
export const newSetupCode = (orgId: string, staffId: string, badgeId: string) =>
  api.post(`${badgePath(staffId, badgeId)}/setup-code`, SetupCodeIssueSchema, undefined, {
    query: { orgId },
  });

/** Clears the person's badge PIN and issues a code for this link. */
export const resetWithCode = async (
  orgId: string,
  staffId: string,
  badgeId: string,
): Promise<SetupIssue | undefined> =>
  (
    await api.post(
      `${staffPath(staffId)}/badge-pin/reset`,
      ResetBadgePinResponseSchema,
      { badgeId },
      { query: { orgId } },
    )
  ).setup;

export const resendInvite = (orgId: string, staffId: string, badgeId: string) =>
  api.post(`${badgePath(staffId, badgeId)}/invite`, BadgeInviteResponseSchema, undefined, {
    query: { orgId },
  });

export const dismissReview = (orgId: string, staffId: string, badgeId: string) =>
  api.post(`${badgePath(staffId, badgeId)}/review/dismiss`, BadgeNotMeResponseSchema, undefined, {
    query: { orgId },
  });

export const unlinkBadge = (orgId: string, staffId: string, badgeId: string) =>
  api.deleteJson(badgePath(staffId, badgeId), StaffBadgeSchema, { query: { orgId } });
