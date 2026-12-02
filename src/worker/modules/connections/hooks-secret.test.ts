import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import demo from '../../connectors/demo/index.ts';
import { connectors } from '../../connectors/registry.ts';
import type { ConnectorContext, ConnectorDefinition, ManagedHook } from '../../connectors/types.ts';
import { all, first, run } from '../../platform/db.ts';
import type { Logger } from '../../platform/log.ts';
import { resetDeps, setDeps } from './deps.ts';
import { toDto } from './dto.ts';
import { registerHooks, renewDueHooks } from './hooks.ts';
import { getConnection } from './repo.ts';
import { listHooks } from './repo-hooks.ts';
import { readPreviousWebhookSecret, readWebhookSecret } from './secrets.ts';
import { remove } from './service.ts';
import { createDemo, type Kit, makeKit, publicResolver } from './test-kit.ts';

const DAY = 24 * 3_600_000;

/** A secret-auth vendor in memory: each registration mints an endpoint and a signing secret. */
function fakeVendor() {
  const live = new Map<string, string>();
  const events: string[] = [];
  const failures = { register: false, unregister: false };
  let seq = 0;
  const definition = {
    ...demo,
    type: 'acme',
    capabilities: { ...demo.capabilities, auth: 'secret', inbound: { webhook: 'managed' } },
    registerWebhooks: async (cc: ConnectorContext<unknown, unknown>) => {
      if (failures.register) throw new Error('vendor refused');
      const id = `we_${++seq}`;
      live.set(id, `whsec_vendor_${seq}`);
      events.push(`register ${id}`);
      return {
        hooks: [{ id, topic: '*', expiresAt: cc.now() + 7 * DAY }] as ManagedHook[],
        signingSecret: `whsec_vendor_${seq}`,
      };
    },
    unregisterWebhooks: async (_cc: unknown, hooks: readonly ManagedHook[]) => {
      for (const h of hooks) events.push(`unregister ${h.id}`);
      if (failures.unregister) throw new Error('vendor down');
      for (const h of hooks) live.delete(h.id);
    },
  } as unknown as ConnectorDefinition;
  return { live, events, failures, definition };
}

let kit: Kit;
let vendor: ReturnType<typeof fakeVendor>;
let connId: string;
let logs: { event: string; data: unknown }[];

beforeEach(async () => {
  vendor = fakeVendor();
  logs = [];
  const real = connectors.get.bind(connectors);
  vi.spyOn(connectors, 'get').mockImplementation(
    (t) => (t === 'demo' || t === 'acme' ? vendor.definition : real(t)) as never,
  );
  kit = await makeKit();
  const recorder: Logger = {
    debug: () => {},
    info: (event, data) => logs.push({ event, data }),
    warn: (event, data) => logs.push({ event, data }),
    error: (event, data) => logs.push({ event, data }),
    child: () => recorder,
  };
  kit.sctx = { ...kit.sctx, log: recorder };
  resetDeps();
  setDeps({ resolver: publicResolver, sleep: async () => {} });
  connId = (await createDemo(kit)).id;
  await run(kit.env.DB, "UPDATE connections SET mode = 'webhook' WHERE id = ?", [connId]);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetDeps();
});

const conn = async () => (await getConnection(kit.env.DB, connId))!;

describe('signing secret', () => {
  it('is stored encrypted as the webhook credential and nowhere else', async () => {
    await registerHooks(kit.sctx, kit.actor, connId);
    const c = await conn();
    expect(await readWebhookSecret(kit.sctx, c)).toBe('whsec_vendor_1');
    const cred = await first<{ ciphertext: unknown; kind: string }>(
      kit.env.DB,
      'SELECT kind, ciphertext FROM credentials WHERE id = ?',
      [c.webhookCredentialId],
    );
    expect(cred?.kind).toBe('webhook');
    const dump = JSON.stringify({
      hooks: await all(kit.env.DB, 'SELECT * FROM connection_hook_registrations'),
      creds: await all(kit.env.DB, 'SELECT * FROM credentials'),
      dto: toDto(kit.env, c, { count: 0, lastAt: null } as never),
      logs,
    });
    expect(dump).not.toContain('whsec_vendor_1');
    expect(JSON.stringify(await listHooks(kit.env.DB, kit.org.id, connId))).not.toContain('vendor');
  });

  it('keeps the old secret verifying during the overlap and the new one after', async () => {
    await registerHooks(kit.sctx, kit.actor, connId);
    await registerHooks(kit.sctx, kit.actor, connId);
    const c = await conn();
    expect(await readWebhookSecret(kit.sctx, c)).toBe('whsec_vendor_2');
    expect(await readPreviousWebhookSecret(kit.sctx, c)).toBe('whsec_vendor_1');
    kit.clock.set(kit.clock.now() + 601_000);
    expect(await readPreviousWebhookSecret(kit.sctx, c)).toBeUndefined();
    expect(await readWebhookSecret(kit.sctx, c)).toBe('whsec_vendor_2');
  });

  it('registers the new hooks before it unregisters the old ones', async () => {
    await registerHooks(kit.sctx, kit.actor, connId);
    vendor.events.length = 0;
    await registerHooks(kit.sctx, kit.actor, connId);
    expect(vendor.events).toEqual(['register we_2', 'unregister we_1']);
    expect((await listHooks(kit.env.DB, kit.org.id, connId)).map((h) => h.id)).toEqual(['we_2']);
  });

  it('removes the endpoint the vendor created when storing fails', async () => {
    vi.spyOn(kit.env.DB, 'batch').mockRejectedValueOnce(new Error('d1 down'));
    await expect(registerHooks(kit.sctx, kit.actor, connId)).rejects.toThrow();
    expect(vendor.events).toEqual(['register we_1', 'unregister we_1']);
    expect(vendor.live.size).toBe(0);
    expect(logs.some((l) => (l.data as { code?: string })?.code === 'CONNECTION_HOOK_ORPHAN')).toBe(
      true,
    );
    expect((await conn()).webhookCredentialId).toBeNull();
  });

  it('renews through the same path and keeps the old hooks when the vendor cannot remove them', async () => {
    await registerHooks(kit.sctx, kit.actor, connId);
    kit.clock.set(kit.clock.now() + 6.5 * DAY);
    vendor.failures.unregister = true;
    await renewDueHooks(kit.sctx);
    const ids = (await listHooks(kit.env.DB, kit.org.id, connId)).map((h) => h.id);
    expect(ids).toHaveLength(1);
    expect(ids).not.toContain('we_1');
    expect(vendor.events).toContain('unregister we_1');
    expect(
      logs.some((l) => (l.data as { code?: string })?.code === 'CONNECTION_HOOK_OLD_REMAINS'),
    ).toBe(true);
  });
});

describe('delete', () => {
  it('unregisters a secret-auth managed connector, and a vendor failure still deletes', async () => {
    await registerHooks(kit.sctx, kit.actor, connId);
    vendor.events.length = 0;
    vendor.failures.unregister = true;
    await remove(kit.sctx, kit.actor, connId);
    expect(vendor.events).toEqual(['unregister we_1']);
    expect(await getConnection(kit.env.DB, connId)).toBeNull();
    expect(
      logs.some((l) => (l.data as { code?: string })?.code === 'CONNECTION_UNREGISTER_FAILED'),
    ).toBe(true);
  });
});
