import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mintVerifiedInbound } from '../billing/inbound-token.ts';
import { jobGrant } from '../platform/authority.ts';
import { createServiceContext, type ServiceContext } from '../platform/service-context.ts';
import { billingIngressGrant } from './billing-ingress.ts';
import { developerSandboxGrant } from './developer-sandbox.ts';
import { personalOrgGrant } from './personal-org.ts';
import { templateSyncGrant } from './template-sync.ts';
import { mintVerifiedWebhook, webhookIngressGrant } from './webhook-ingress.ts';

const made = vi.hoisted(() => ({ ctxs: [] as unknown[] }));
vi.mock('../platform/service-context.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../platform/service-context.ts')>();
  return {
    ...actual,
    createJobContext: (...args: Parameters<typeof actual.createJobContext>) => {
      const ctx = actual.createJobContext(...args);
      made.ctxs.push(ctx);
      return ctx;
    },
  };
});

const route = createServiceContext(env);
const FACTORIES: Record<string, () => unknown> = {
  'billing-inbound': () =>
    billingIngressGrant(
      route,
      mintVerifiedInbound({ provider: 'p', remoteEventId: 'e', payload: {} }),
    ),
  'developer-sandbox': () =>
    developerSandboxGrant(route, 'platform.job.developer_sandbox.create', []),
  'personal-org': () => personalOrgGrant(route, 'platform.job.personal_org.suspend'),
  'template-sync': () => templateSyncGrant(route, []),
  'connection-webhook': () =>
    webhookIngressGrant(route, mintVerifiedWebhook({ orgId: 'o1', id: 'c1' }), {}),
};

describe.each(Object.entries(FACTORIES))('%s job context', (name, make) => {
  beforeEach(() => {
    made.ctxs.length = 0;
  });
  it('grants its own purpose', () => {
    expect(make).not.toThrow(/may not use/);
  });
  it.each(['org_mode.job.org.purge_void', 'platform.job.other'])('refuses %s', (purpose) => {
    try {
      make();
    } catch {
      // the grant may fail its own checks; only the context it minted matters here
    }
    const ctx = made.ctxs[0] as ServiceContext;
    expect(ctx).toBeDefined();
    expect(() => jobGrant(ctx, { purpose, job: name } as never)).toThrow(/may not use/);
  });
});
