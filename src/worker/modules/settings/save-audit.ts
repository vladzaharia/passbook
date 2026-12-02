import type { AuditRow } from '../../platform/authority.ts';
import type { Actor } from '../../platform/context.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { redactDetail } from '../audit/redact.ts';
import type { FloorWrite } from '../retention/changes.ts';
import type { SettingEntry } from './inherit.ts';
import { registryFor } from './registry.ts';

export type SettingChanges = Record<string, { from: unknown; to: unknown }>;

/**
 * What a save changes, from the stored values read under the revision the write fences on, and the
 * `settings.update` row that commits in the write's batch (none when nothing changes).
 */
export function saveAudit(
  ctx: ServiceContext,
  actor: Actor,
  input: { scope: string; orgId: string | null; stepUp?: boolean | undefined },
  before: readonly SettingEntry[],
  write: {
    upserts: Record<string, unknown>;
    deletes: readonly string[];
    floors: readonly FloorWrite[];
  },
): { changes: SettingChanges; audit: AuditRow | undefined } {
  const registry = registryFor(input.scope);
  const changes: SettingChanges = {};
  for (const entry of before) {
    const set = entry.key in write.upserts;
    if (!set && !write.deletes.includes(entry.key)) continue;
    const to = set ? write.upserts[entry.key] : (registry.get(entry.key)?.default ?? null);
    // The org's zone defaults to Seattle: saving that value is a choice, so it is audited.
    const chosen = entry.key === 'org.timeZone' && (entry.source === 'org') !== set;
    if (chosen || JSON.stringify(entry.value) !== JSON.stringify(to))
      changes[entry.key] = { from: entry.value ?? null, to };
  }
  if (Object.keys(changes).length === 0) return { changes, audit: undefined };
  const floors = write.floors.flatMap((f) =>
    f.change.kind === 'set'
      ? [{ orgId: f.orgId, cls: f.cls, days: f.change.days, until: f.change.until }]
      : [],
  );
  const detail = {
    changes,
    ...(input.stepUp ? { stepUp: true } : {}),
    ...(write.floors.length ? { retentionFloors: floors } : {}),
  };
  return {
    changes,
    audit: {
      at: ctx.clock.now(),
      orgId: input.orgId,
      actorType: actor.type,
      actorId: actor.id,
      action: 'settings.update',
      targetType: 'settings',
      targetId: input.scope,
      requestId: ctx.requestId ?? null,
      ipPrefix: null,
      detail: JSON.stringify(redactDetail(detail)),
    },
  };
}
