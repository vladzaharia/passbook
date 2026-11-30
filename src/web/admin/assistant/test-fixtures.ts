import type { PassJson } from '@/passkit/types.ts';
import type { AssistantRun, AssistantStatus } from '@/shared/contracts/assistant.ts';
import type { OrgCapability } from '@/shared/contracts/org-membership.ts';
import { normalize } from '@/shared/pass-view/index.ts';
import { json, membershipFixture } from '../../lib/test-utils.tsx';
import { previewsHandler } from '../passes/test-fixtures.ts';

export const ORG_ID = 'org1';

export const member = (capabilities?: OrgCapability[]) =>
  membershipFixture(ORG_ID, {
    orgName: "Henry's",
    ...(capabilities ? { capabilities } : {}),
  });

export function statusFixture(
  over: Partial<AssistantStatus> & { used?: number; limit?: number | null } = {},
): AssistantStatus {
  const { used = 40, limit = 300, ...rest } = over;
  return {
    available: true,
    reason: null,
    paused: false,
    nextPlan: null,
    banner: null,
    credits: { used, limit, resetsAt: Date.UTC(2026, 11, 1, 12), timeZone: 'America/Los_Angeles' },
    ...rest,
  };
}

export function runFixture(over: Partial<AssistantRun> = {}): AssistantRun {
  return {
    id: 'run1',
    threadId: 'th1',
    kind: 'create',
    status: 'running',
    operationId: null,
    phase: 'reading',
    phaseDetail: null,
    interim: null,
    credits: { reserved: 15, charged: 0 },
    proposal: null,
    links: [],
    resultTemplateId: null,
    result: null,
    preview: null,
    summary: null,
    startedAt: Date.now() - 5000,
    endedAt: null,
    ...over,
  };
}

export const statusHandler = (s: AssistantStatus) => () => json(s);

export const templatePreviewHandler = () =>
  json({
    passJson: {
      formatVersion: 1,
      organizationName: "Henry's",
      description: 'Membership',
      generic: {},
    },
    warnings: [],
    assetBaseUrl: '/a',
    assetNames: [],
  });

export { previewsHandler };

/** A drafted card as the API sends it: the pass view PassCard renders. */
export const previewFixture = () =>
  normalize(
    {
      formatVersion: 1,
      organizationName: "Henry's",
      description: 'Punch card',
      generic: { primaryFields: [{ key: 'n', label: 'Punches', value: '3 / 10' }] },
    } as unknown as PassJson,
    { assets: {} },
  ) as unknown as Record<string, unknown>;
