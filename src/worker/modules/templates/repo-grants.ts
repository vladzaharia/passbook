import { type Grant, grant, jobGrant } from '../../platform/authority.ts';
import { type Check, rawCheck, unlimitedActor } from '../../platform/authority-checks.ts';
import type { Principal } from '../../platform/authority-principal.ts';
import type { DenialOptions } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { membershipCapability, tenantPrincipal } from '../passes/repo-authority.ts';
import type { TemplateAuthority } from './access.ts';
import { userIsActiveAdmin } from './repo-grant-checks.ts';
import { creatorGrantsParams, creatorGrantsSql } from './repo-key-creator.ts';
import { keyRunGrantSql } from './repo-key-run.ts';

/** Every table a template grant writes, typed or through parts. Anything else is refused. */
const TEMPLATE_TABLES = [
  'templates',
  'template_candidates',
  'template_approvals',
  'template_releases',
  'template_release_revocations',
  'template_forks',
  'template_version_bases',
  'template_versions',
  'template_version_extras',
  'template_version_extra_sets',
  'template_version_hashes',
  'template_release_reissues',
  'template_imports',
  'workflow_runs',
  'scan_events',
  'settings',
] as const;

export interface TemplateGrantOptions {
  /** Request-bound codes for refusals (for example `{ stale: 'TEMPLATE_VERSION_CONFLICT' }`). */
  codes?: DenialOptions['codes'];
  target?: string;
  checks?: Check[];
  /**
   * Work queued earlier (an import): the member needs no live session, only an unrevoked membership and
   * the org `access_revision` captured with the work (owner answer 2). A platform administrator runs as
   * the import job, valid while the user is active.
   */
  deferred?: boolean;
  /** Tables the caller's own included parts write, beyond the template tables. */
  alsoTables?: readonly string[];
}

export function templatePrincipal(authority: TemplateAuthority, deferred: boolean): Principal {
  if (authority.kind === 'platform')
    return {
      kind: 'platform',
      userId: authority.userId,
      sessionIdHash: authority.sessionId,
    };
  if (authority.kind === 'api_key') {
    // Queued work outlives a key's request, so a key never starts any.
    if (deferred) throw new Error('A key cannot start deferred template work.');
    return tenantPrincipal(authority);
  }
  if (!deferred && authority.kind !== 'deferred') return tenantPrincipal(authority);
  // A run a key started acts through the key: its grant proves the key, its scope and the org revision.
  if (authority.kind === 'deferred' && authority.key)
    return {
      kind: 'api_key',
      keyId: authority.key.keyId,
      scope: 'templates:write',
      orgAccessRevision: authority.orgAccessRevision,
    };
  return {
    kind: 'membership',
    membershipId: authority.membershipId,
    via: 'deferred',
    orgAccessRevision: authority.orgAccessRevision,
    // Work captured without the user's revision is refused, never revived.
    userAccessRevision: authority.userAccessRevision ?? 0,
    mode: authority.mode,
  };
}

/**
 * A grant for one captured template authority. A member holds an org grant (`org.template.<action>`)
 * and the membership's own roles must grant the captured capability; a platform administrator holds a
 * platform grant (`platform.template.<action>`) and needs a live admin session.
 */
export function templateGrant(
  ctx: ServiceContext,
  authority: TemplateAuthority,
  action: string,
  options: TemplateGrantOptions = {},
): Grant {
  const deferred = options.deferred === true || authority.kind === 'deferred';
  const shared = {
    ...(options.target === undefined ? {} : { target: options.target }),
    ...(options.codes ? { codes: options.codes } : {}),
    tables: [...TEMPLATE_TABLES, ...(options.alsoTables ?? [])],
  };
  const extra = options.checks ?? [];
  if (authority.kind === 'api_key')
    return grant(ctx, {
      purpose: `org.template.${action}`,
      principal: templatePrincipal(authority, deferred),
      checks: [
        rawCheck(
          'actor',
          creatorGrantsSql,
          creatorGrantsParams(authority.membershipId, authority.userId, authority.capability),
        ),
        ...extra,
      ],
      ...shared,
    });
  if (authority.kind === 'deferred' && authority.key) {
    const key = keyRunGrantSql(authority.key.keyId);
    return grant(ctx, {
      purpose: `org.template.${action}`,
      principal: templatePrincipal(authority, deferred),
      checks: [
        unlimitedActor,
        rawCheck('actor', key.sql, key.params),
        rawCheck(
          'actor',
          creatorGrantsSql,
          creatorGrantsParams(authority.membershipId, authority.userId, authority.capability),
        ),
        ...extra,
      ],
      ...shared,
    });
  }
  if (authority.kind === 'session' || authority.kind === 'deferred')
    return grant(ctx, {
      purpose: `org.template.${action}`,
      principal: templatePrincipal(authority, deferred),
      checks: [membershipCapability(authority.membershipId, authority.capability), ...extra],
      ...shared,
    });
  if (!deferred)
    return grant(ctx, {
      purpose: `platform.template.${action}`,
      principal: templatePrincipal(authority, false),
      checks: extra,
      ...shared,
    });
  return jobGrant(ctx, {
    job: 'template-import',
    purpose: `platform.job.template_${action}`,
    // Work captured without the user's revision is refused, never revived.
    checks: [userIsActiveAdmin(authority.userId, authority.userAccessRevision ?? 0), ...extra],
    ...shared,
  });
}

/**
 * The grants of one operation: check-only grants first (they see the state before the write), the
 * writing grant last. All share their refusal codes, so they commit as one batch (`grantedBatch`).
 */
export function templateGrants(
  ctx: ServiceContext,
  authorities: TemplateAuthority[],
  action: string,
  options: TemplateGrantOptions,
  writerIndex = 0,
): { writer: Grant; all: Grant[] } {
  const all = authorities.map((authority, i) =>
    templateGrant(ctx, authority, i === writerIndex ? action : `${action}_check`, {
      ...options,
      checks: i === writerIndex ? (options.checks ?? []) : [],
    }),
  );
  const writer = all[writerIndex];
  if (!writer) throw new Error('A template write needs an authority.');
  const ordered = [...all.filter((g) => g !== writer), writer];
  return { writer, all: ordered };
}
