import { expect, it, vi } from 'vitest';
import type { RelationshipInput } from '../src/worker/modules/people/relationship-types.ts';
import { prepareRelationshipRequests } from '../src/worker/modules/people/repo-requests.ts';
import type { Grant } from '../src/worker/platform/authority.ts';
import type { ServiceContext } from '../src/worker/platform/service-context.ts';

it('creates one request per pinned policy for the exact beneficiary with independent timing', async () => {
  const all = vi.fn().mockResolvedValue({
    results: [
      { id: 'pin1', ask_at: 'when_added' },
      { id: 'pin2', ask_at: 'first_scan' },
    ],
  });
  const bind = vi.fn().mockReturnValue({ all });
  const ctx = {
    env: { DB: { prepare: () => ({ bind }) } },
    ids: { id: vi.fn().mockReturnValueOnce('r1').mockReturnValueOnce('r2') },
  } as unknown as ServiceContext;
  const row: RelationshipInput = {
    orgId: 'o',
    mode: 'test',
    passId: 'p',
    relationshipId: 'rel',
    relationshipGeneration: 3,
    ownerGeneration: 2,
    subjectId: 'subject',
    subjectLinkId: 'link',
    beneficiarySlot: 'self',
    now: 10,
  };
  const prepared = await prepareRelationshipRequests(ctx, row);
  expect(bind).toHaveBeenCalledWith('o', 'test', 'p');
  expect(prepared.checks).toHaveLength(3);
  const insertSelect = vi.fn();
  const assert = vi.fn();
  prepared.write({ insertSelect, assert } as unknown as Grant);
  expect(insertSelect).toHaveBeenNthCalledWith(
    1,
    'profile_requests',
    expect.any(Array),
    ['r1', 'pin1', 'rel', 3, 'pending', 1, 10],
    expect.any(Object),
  );
  expect(insertSelect).toHaveBeenNthCalledWith(
    2,
    'profile_requests',
    expect.any(Array),
    ['r2', 'pin2', 'rel', 3, 'upcoming', 1, 10],
    expect.any(Object),
  );
  expect(assert).toHaveBeenCalledTimes(2);
});
