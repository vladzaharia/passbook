import { describe, expect, it } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import { casPublish, type PublishWrite } from './repo-write-publish.ts';

describe('casPublish alsoCommit', () => {
  it.each([
    ['a commit', { commit: {} }],
    ['a connection context', { connectionContext: {} }],
    ['no authority', {}],
  ])('refuses it with %s: it would be dropped', async (_n, extra) => {
    const w = { alsoCommit: () => undefined, ...extra } as unknown as PublishWrite;
    await expect(casPublish({} as ServiceContext, w)).rejects.toThrow(/alsoCommit/);
  });
});
