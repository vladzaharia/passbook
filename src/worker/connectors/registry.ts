import { z } from 'zod';
import { connectorDefinitions } from '../../generated/connectors.ts';
import { RECIPE_CONNECTOR } from '../../shared/contracts/connections-mapping.ts';
import { type AnyConnector as ConnectorDefinition, legacyFlags } from './types.ts';

export interface ConnectorRegistry {
  get(type: string): ConnectorDefinition | undefined;
  list(): ConnectorDefinition[];
}

const FLAG_KEYS = ['poll', 'delta', 'webhook', 'import', 'snapshot', 'upload'] as const;

/** Every way a declaration can disagree with the methods present; empty when it matches. */
function mismatches(d: ConnectorDefinition): string[] {
  const caps = d.capabilities;
  const read = caps.read ?? {};
  const webhook = caps.inbound?.webhook ?? 'none';
  const writes = Object.entries(caps.write?.objects ?? {});
  const writesSomething = writes.length > 0 || (caps.outbound?.events.length ?? 0) > 0;
  const has = (m: keyof ConnectorDefinition) => typeof d[m] === 'function';
  const out: string[] = [];
  const need = (ok: unknown, message: string) => {
    if (!ok) out.push(message);
  };

  need(
    !has('listChanges') || read.list || read.upload,
    'listChanges needs read.list or read.upload',
  );
  need(!read.list || has('listChanges'), 'read.list needs listChanges');
  need(!read.upload || has('listChanges'), 'read.upload needs listChanges');
  need(!read.delta || read.list, 'read.delta needs read.list');
  need(!!read.import === has('importRecords'), 'read.import and importRecords go together');
  need(
    (webhook !== 'none') === has('verifyWebhook'),
    'inbound.webhook and verifyWebhook go together',
  );
  const managedMethods = has('registerWebhooks') && has('unregisterWebhooks');
  need(
    webhook === 'managed' ? managedMethods : !has('registerWebhooks') && !has('unregisterWebhooks'),
    'managed webhooks need registerWebhooks and unregisterWebhooks, and only managed may have them',
  );
  need(!has('renewWebhooks') || webhook === 'managed', 'renewWebhooks needs managed webhooks');
  need(
    writesSomething === (has('mapEvent') && has('write')) && has('mapEvent') === has('write'),
    'write.objects or outbound.events need mapEvent and write, and mapEvent and write need them',
  );
  need(
    writes.length === 0 || (caps.outbound?.events.length ?? 0) > 0,
    'write.objects needs outbound.events',
  );
  for (const [object, ops] of writes) {
    need(d.objects?.[object], `written object ${object} is not in the objects catalog`);
    need(
      ops.length > 0 && new Set(ops).size === ops.length,
      `written object ${object} needs distinct ops`,
    );
  }
  for (const [object, entry] of Object.entries(d.objects ?? {})) {
    for (const [field, f] of Object.entries(entry.fields)) {
      need(f.direction !== 'both' || f.master, `two-way field ${object}.${field} needs a master`);
    }
    const outgoing = Object.values(entry.fields).some((f) => f.direction !== 'in');
    need(
      !outgoing || caps.write?.objects[object],
      `object ${object} has outgoing fields but is not written`,
    );
  }
  need(Object.keys(d.objects ?? {}).length > 0, 'every connector declares the objects it can sync');
  need(
    Object.keys(d.objects ?? {}).length <= 1 || d.objectOf,
    'a connector with several objects needs objectOf',
  );
  need((caps.auth === 'oauth2') === (d.oauth !== undefined), 'auth oauth2 and oauth go together');
  if (d.oauth) out.push(...oauthHostProblems(d.oauth));
  need(
    caps.auth !== 'none' || (d.secretSchema === undefined && webhook === 'none'),
    'auth none allows no secretSchema and no inbound webhook',
  );
  need(
    caps.auth !== 'secret' || d.secretSchema !== undefined || webhook !== 'none',
    'auth secret needs a secretSchema or an inbound webhook',
  );
  const derived = legacyFlags(caps);
  need(
    FLAG_KEYS.every((k) => k === 'snapshot' || caps[k] === derived[k]),
    'capability flags must come from declareCapabilities',
  );
  return out;
}

/**
 * Calls every URL builder with a config whose every value is a foreign host: a URL that follows the config
 * lands outside `hosts` and is refused, so an org admin cannot point the platform client secret elsewhere.
 */
function oauthHostProblems(oauth: NonNullable<ConnectorDefinition['oauth']>): string[] {
  const probe = new Proxy({}, { get: () => 'probe.invalid' });
  const allowed = new Set(oauth.hosts.map((h) => h.toLowerCase()));
  const out: string[] = [];
  if (allowed.size === 0) out.push('oauth.hosts is empty');
  const urls: [string, (c: never) => string][] = [
    ['authorizeUrl', oauth.authorizeUrl],
    ['tokenUrl', oauth.tokenUrl],
    ...(oauth.revokeUrl ? [['revokeUrl', oauth.revokeUrl] as [string, (c: never) => string]] : []),
  ];
  for (const [name, build] of urls) {
    try {
      const url = new URL(build(probe as never));
      if (url.protocol !== 'https:' || !allowed.has(url.hostname))
        out.push(`oauth.${name} must be https on a host in oauth.hosts, whatever the config says`);
    } catch {
      out.push(`oauth.${name} must return an absolute URL for any config`);
    }
  }
  return out;
}

export function defineRegistry(definitions: readonly ConnectorDefinition[]): ConnectorRegistry {
  const byType = new Map<string, ConnectorDefinition>();
  for (const definition of definitions as readonly ConnectorDefinition[]) {
    if (byType.has(definition.type)) throw new Error(`Duplicate connector ${definition.type}`);
    const problems = mismatches(definition);
    if (problems.length > 0) {
      throw new Error(`Connector ${definition.type} declaration mismatch: ${problems.join('; ')}`);
    }
    byType.set(definition.type, definition);
  }
  // `webhook-push/<recipe>`: the named connector with the recipe filled in when a stored config lacks it.
  const aliases = new Map<string, ConnectorDefinition>();
  for (const definition of byType.values()) {
    for (const r of definition.recipes ?? []) {
      if (RECIPE_CONNECTOR[r.id as keyof typeof RECIPE_CONNECTOR] !== definition.type) continue;
      aliases.set(`webhook-push/${r.id}`, {
        ...definition,
        type: `webhook-push/${r.id}`,
        configSchema: z.preprocess(
          (v) => ({ recipe: r.id, ...(v as object) }),
          definition.configSchema,
        ) as typeof definition.configSchema,
      } as ConnectorDefinition);
    }
  }
  return {
    get: (type) => byType.get(type) ?? aliases.get(type),
    list: () => [...byType.values()],
  };
}

/** Generated from src/worker/connectors/<type>/index.ts by `npm run gen`. */
export const connectors: ConnectorRegistry = defineRegistry(connectorDefinitions);
